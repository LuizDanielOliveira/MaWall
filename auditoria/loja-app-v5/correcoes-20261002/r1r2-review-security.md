# Ondas R1 + R2: revisão de segurança (02/10/2026)

**Revisor:** agente de segurança, **só leitura**. Nenhum arquivo do repositório foi alterado além deste relatório.

**Árvore:** `fix/loja-v5-r1r2` sobre `1e567491`, com as mudanças não commitadas da R1, da R2 e da integração (`git diff` / `git status` em `C:/Users/Luiz/Documents/GitHub/MaWall`). Li também o relatório de integração `r1r2-gate.md`.

**Sondas executáveis** em `scratchpad/r1r2-sec/`. Rodam com Node 22.23.3 portátil, a partir de `services/api`, sobre o `dist` compilado às 13:14 (depois da última mudança de `src` que elas leem):
- `probe-self-erase.cjs`: roda o `DataSubjectService` real com um Prisma falso que grava cada chamada;
- `probe-password.cjs`: roda a regra X7 compilada contra senhas comuns.

## Veredito

**Um bloqueador.** "Excluir minha conta" (c2) apaga nome, telefone e observação de entrega de **todos os pedidos da rede** que têm o telefone da conta. A conta de senha nunca provou esse telefone. Então qualquer pessoa que resolve um captcha consegue:
- cadastrar o número de outra pessoa;
- digitar EXCLUIR;
- e redigir o histórico de pedidos dessa pessoa: iFood, balcão, entrega e loja.

O efeito não tem volta. A mesma rota também responde, para um anônimo, se aquele telefone tem um pedido em andamento **agora**.

**Dois *major*:**
1. O teto de cadastro por filial (D4) é um DoS barato do cadastro. Com "exigir conta" valendo (D3), cliente novo **não consegue pedir**.
2. "Redefinir acesso" (c1) é uma tomada de conta silenciosa, à mão de quem tem `customer.manage`: o cliente não é avisado, não há motivo registrado e o uso do link não deixa trilha.

**O resto é *minor*.** O núcleo pedido no ataque segurou: token, expiração, uso único, revogação de sessões, CSRF, trava do "exigir conta", contadores, isolamento por tenant, permissões e migração (§2).

| # | Sev. | Título | Barra |
|---|---|---|---|
| B1 | **blocker** | "Excluir minha conta" de conta de senha redige os pedidos da REDE pelo telefone **não provado**, e o 409 de "pedido em andamento" vira oráculo sobre terceiros | merge |
| M1 | major | O teto de cadastro por filial (120/h) é esgotável por quem paga captcha. Com "exigir conta", o cliente novo não pede. A cota é gasta antes da validação e até em cadastro que falha | merge (ou decisão do dono por escrito) |
| M2 | major | "Redefinir acesso" é tomada de conta silenciosa para `customer.manage` (Gerente): sem aviso ao cliente, sem motivo, permitido mesmo com e-mail confirmado, consumo sem auditoria | merge (ou decisão do dono por escrito) |
| m1 | minor | A confirmação "EXCLUIR" do servidor é satisfeita por uma constante do cliente. Ação irreversível sem pedir a senha de novo | — |
| m2 | minor | A lista X7 aceita `Senha@123`, `Mudar@2026`, `admin@123`, `12345a`, `102030a` (medido) | — |
| m3 | minor | D5 nos registros antigos: `Customer.preferences` de 29/09 a 02/10 diz `marketingOptIn: true` sem `marketingOptInUsable`, e o CRM devolve o JSON cru. O espelho grava `phoneVerified: false` até para conta OTP utilizável | antes de qualquer campanha |
| m4 | minor | F5: o aceite de pedido pago acima do teto do cupom não tem limite de estouro | revisão de pagamento |
| m5 | minor | `clientIpTrusted` esquece a sonda de documentação em 60 min e é por processo. Nunca pode guardar um controle | — |
| m6 | minor | `QUOTE_STALE` conta pelo código que o cliente **declarou**: quem envia pode inflar o contador de qualquer cupom que conheça | — |

---

## 1. Achados

### B1 (blocker): "Excluir minha conta" redige pedidos de terceiros pelo telefone não provado

**Onde.** A rota é `public-customer.controller.ts:457` (`POST /s/:slug/me/erase`), que chama `DataSubjectService.eraseOwnStoreCustomerAccount` (`data-subject.service.ts:1002`). Esse método chama o núcleo `eraseStoreCustomerAccountCore` (`:1040`), o mesmo do encarregado. Os dois pontos que atravessam pessoas:
- `:1104-1110`: `order.count` por `customerPhone IN storeCustomerPhoneVariants(account.phoneE164)`, em toda a rede, com status em andamento;
- `:1140-1146`: `order.updateMany({ tenantId, customerPhone IN phones })`, que grava `customerName = ERASED_SUBJECT_NAME`, `customerPhone = null` e `fulfillmentNote = null`.

**Por que é defeito agora, e não antes.** No caminho do encarregado, "a pessoa" foi conferida por um humano (4 últimos dígitos e motivo). No caminho novo, a única prova é a sessão de uma conta de **senha**. E o próprio R1 escreve que esse telefone não vale como identidade:
- `store-customer-marketing.ts`: "qualquer um cria a conta com o numero de outra pessoa";
- `phoneVerifiedOf = passwordChangedAt === null`;
- o cadastro "never adopt[s] … CRM row or guest order solely from a claimed phone" (`store-customer-password.service.ts:175`).

O desenho já se recusa a **ligar** os pedidos a esse telefone, mas a exclusão os **apaga** por ele.

**Medido** (`probe-self-erase.cjs`, `DataSubjectService` compilado e conta com `passwordChangedAt` preenchido, isto é, telefone não provado):
```
--- pedidos em andamento com o telefone: 0
order.count where={"tenantId":"t1","customerPhone":{"in":["+5511977776095","5511977776095","11977776095"]},"status":{"in":["DRAFT","SENT","IN_PREPARATION","PARTIALLY_READY","READY"]}}
order.updateMany where={"tenantId":"t1","customerPhone":{"in":["+5511977776095","5511977776095","11977776095"]}}
resposta ao chamador anonimo: {"erasedAt":"..."}
--- pedidos em andamento com o telefone: 1
resposta ao chamador anonimo: {"error":{"code":"CUSTOMER_ERASURE_ORDER_IN_FLIGHT","message":"Voce tem um pedido em andamento. Espere ele terminar e tente de novo."}}
```

**Cenário.** Um número aparece em pedidos de iFood (`channel-order-materializer.ts:687`), balcão ou entrega, e não tem conta na loja (a maioria dos clientes). Qualquer pessoa pode então:
1. cadastrar esse número (captcha, 5/h por telefone, 30/h por IP);
2. chamar `/me/erase` com `{"confirmation":"EXCLUIR"}`;
3. com isso, todos os pedidos daquela pessoa na rede perdem nome, telefone e observação de entrega, sem volta.

Antes do passo 2, a mesma chamada funciona como **oráculo**: 409 `ORDER_IN_FLIGHT` diz que o dono daquele número tem um pedido em preparo ou a caminho agora. Isso vaza a atividade de um terceiro: "ele está pedindo comida agora".

O teste novo (`store-customer.integration.spec.ts:2471`) só prova a conta do próprio cadastro e não semeia nenhum `Order` de outra origem com o mesmo telefone. Por isso o gate não viu.

**Correção concreta.** O caminho do encarregado não muda (o humano conferiu). No núcleo, quando `requestedBy === 'CUSTOMER_SELF_SERVICE'` **e** `!phoneVerifiedOf(account)` (ler `passwordChangedAt` em `getStoreCustomerAccount`):
- **Em andamento:** contar só os pedidos **ligados à conta**: `Order.id IN (SELECT orderId FROM PublicOrderTicket WHERE tenantId=… AND storeCustomerAccountId=account.id)`. Nunca contar por telefone. A frase do 409 continua a mesma.
- **Redação de `Order`:** o mesmo filtro pelo vínculo, nunca `customerPhone IN phones`. O relatório (`remainders`) ganha uma linha "pedidos com este telefone que não são desta conta: só o encarregado elimina, depois de conferir a pessoa", sem contagem para o chamador público.
- **Conta OTP** (`phoneVerified === true`): o telefone foi provado, e o comportamento atual pode ficar.
- **Spec de integração:** semear um `Order` de canal (`customerPhone` = o número) mais a conta de senha com o mesmo número. Depois do `eraseOwnStoreCustomerAccount`, o `Order` continua com nome e telefone; com esse `Order` em `SENT`, a exclusão **passa** (não é dela).

### M1 (major): teto de cadastro por filial, um DoS barato. Com "exigir conta", zero pedido de cliente novo

**Onde.** `store-customer-password.service.ts`:
- `:155-157`: `admit` (IP 30/h e telefone 5/h por tenant, mais captcha), depois `admitBranchRegistration`, e só então `hashPassword`;
- `:688-746`: a reserva `closed:customer-register-branch:<tenant>:<branch>`, com padrão de 120/h, devolve 429 `CUSTOMER_REGISTRATION_BRANCH_LIMIT`.

**O ataque.** O telefone não é provado, então números aleatórios bastam, e cada um vale 5 tentativas por hora. Saem 120 cadastros por hora com:
- 4 IPs (30/h cada; com o IP real da R0, um proxy residencial custa centavos);
- 120 captchas resolvidos (serviço pago, ordem de US$ 1–3 por mil).

A cota da filial fica tomada pela janela inteira, e o ataque se repete a cada hora.

**A consequência** está escrita no próprio alerta (`public-storefront-flood.service.ts:262`): "a loja que exige conta para de receber pedido de cliente novo". Isso contraria a regra que a R1 implementou para o X8 ("a loja nunca cai para zero pedidos") e a D3 do dono (exigir conta vale para **todo** pedido, dinheiro e mesa inclusive).

**Agravantes:**
- **A cota é gasta antes da validação barata.** Nome e e-mail inválidos (`:160-165`) e o aviso de privacidade ausente (`:166-169`) recusam **depois** da reserva. O telefone já cadastrado também gasta cota: o P2002 (`REGISTRATION_UNAVAILABLE`, `:233-244`) cai depois da reserva. O atacante esgota a filial sem criar conta nenhuma, e o painel mostra "N cadastros" que não existem.
- **O dono não tem alavanca.** O alerta manda "avisar o suporte". A saída que ele tem, desligar "Exigir conta", não está dita.

**Correção concreta** (em ordem de custo):
1. **Mover a validação para antes da reserva.** Validar nome, e-mail e aviso de privacidade antes de `admit`/`admitBranchRegistration`. Contar só o cadastro que **comitou**: reservar, e devolver a vaga quando a transação falhar. Se o `QuoteQuotaStore` não tiver devolução, use `peek` antes da criação e `reserve` depois do commit, aceitando a corrida de poucos.
2. **Seguir a mesma regra do X8 com o teto estourado.** Se a filial tem `requireCustomerAccountBeforePayment` efetivo e o teto de cadastro está recusando, o envio do pedido aceita **visitante** e acende o alerta. É a mesma trava de `store-account-requirement.ts`, com um terceiro motivo (`REGISTRATION_CAPPED`). O teto continua protegendo o cadastro, mas não derruba a venda.
3. **Dizer a alavanca no alerta CRITICAL:** "se quiser, desligue 'Exigir conta' em Loja › Clientes enquanto durar".

Se o dono preferir manter o comportamento atual, registrar a decisão por escrito, porque ela troca "cadastro em série" por "zero pedido novo".

### M2 (major): "Redefinir acesso" é tomada de conta silenciosa nas mãos de `customer.manage`

**O que segurou** está em §2.1: entropia, uso único, 30 min, tenant, revogação de sessões e trilha da emissão. O problema é **quem** pode usar e o que fica **invisível**.

**Fatos:**
- **Quem emite.** `customer.manage` vem de fábrica para Dono e **Gerente** (`rbac-catalog.ts:396-402`). O Gerente **não** tem `tenant.manage` e por isso não administra o Clube (`GET/PUT /v1/storefront/loyalty | tenant.manage`).
  - Com o link, ele assume a conta, troca a senha que ele mesmo escolhe e passa a ver endereço de casa, histórico e (com e-mail confirmado, D1) a lista de cartões salvos.
  - Ele pode resgatar os **pontos** do cliente em pedido próprio, que é exatamente a autoridade que o cargo dele não tem.
  - Cobrar o cartão pede o CVV (`mercadopago-wallet.client.ts:191`), então a perda direta é de pontos e de dados, não de dinheiro.
- **A emissão não pede motivo.** A eliminação pede motivo e os 4 dígitos; aqui não há nem uma coisa nem outra (`store-customer-admin.controller.ts`, `resetAccess(user, id)`).
- **É permitida mesmo com e-mail confirmado** (`issueStaffReset`, `:534-565`), quando a própria pessoa recupera sozinha pelo "Esqueci a senha". O comentário do próprio código diz que o link da equipe "existe justamente para a conta SEM e-mail".
- **O cliente não é avisado** nem quando o link sai nem quando é usado. Só descobre quando cai de todos os aparelhos.
- **O uso do link não deixa trilha.** `consumeLink` (`:406-509`) não audita. A plataforma tem o precedente (`auth.password_reset_completed`, `identity-action.service.ts:1003`).
- **A tela não ensina o procedimento.** "Confira antes que é mesmo a pessoa" (`clients.pt-BR.ts:360`) e o botão "Copiar só o link" deixam a equipe mandar o link para **qualquer** WhatsApp. É o roteiro clássico de engenharia social: "sou o fulano, troquei de número, manda pra este".

**Correção concreta:**
1. **Com `recoveryEmailVerifiedAt` presente:**
   - recusar com 409 `CUSTOMER_ACCOUNT_SELF_RECOVERABLE` ("a pessoa recupera pelo e-mail");
   - ou, se o dono quiser manter a porta, mandar um e-mail ao endereço confirmado na emissão e no uso ("a loja gerou um link para redefinir sua senha às HH:MM; se não foi você, fale com a loja").
2. **Exigir no corpo** `{ reason, phoneLast4 }`, como a eliminação faz:
   - o servidor confere os 4 dígitos contra `phoneE164`;
   - o motivo vai para a trilha `customer.account.access_reset_issued`.
3. **Auditar o consumo:** `customer.account.access_reset_completed`, com `staffIssued`, `tokenId` e o hash do IP com o sal da filial. Na tela da conta do cliente, uma linha única: "Sua senha foi redefinida pela loja em …".
4. **Na UI:**
   - trocar a frase por "Envie só para o WhatsApp do próprio número da conta";
   - deixar "Abrir a conversa" (que já usa o número da conta) como ação principal;
   - tirar "Copiar só o link", ou deixá-lo atrás de "outro número?" com o aviso.

Os itens 1–3 fecham o risco no servidor; o item 4 é procedimento.

### m1 (minor): confirmação "EXCLUIR" decorativa no servidor; ação irreversível sem pedir a senha de novo

- `apps/menu/src/api-customer.ts:125` manda sempre `{"confirmation":"EXCLUIR"}`. A palavra digitada (`eraseWord`, `VerifiedAccountScreen.tsx:91-92`) só habilita o botão. A conferência do servidor (`data-subject.service.ts:1008-1015`) não protege contra nada que a tela não proteja: um defeito futuro de UI que chame `eraseAccount` passa direto.
- **Correção:** passar o texto digitado, `eraseAccount(slug, token, eraseWord)`, e deixar o servidor normalizar.
- **Correção 2 (recomendada):** para conta com senha, pedir a **senha atual** no corpo e conferir com `argon2.verify` sob a mesma trava, como `addRecoveryEmail` (`store-customer-password.service.ts:361-364`) já faz.
  - O motivo: a senha mínima é de 5 caracteres e o login é um telefone público. Quem adivinhou a senha, ou pegou o aparelho destravado, não deveria conseguir apagar a conta e os pontos com uma palavra.
  - A conta OTP fica só com a palavra.

### m2 (minor): a lista X7 deixa passar o "@" no meio e sequência mais letra (medido)

`probe-password.cjs` contra `dist/public-store/customer/customer-password-policy.js` (`null` = aceita):
```
"senha@123" null   "Senha@123" null   "mudar@123" null   "Mudar@2026" null
"brasil@123" null  "admin@123" null   "senha#123" null
"102030a" null     "12345a" null      "a12345" null
(controles recusados: senha123, senha 123, s3nh4, p@ssw0rd, flamengo10, 123mudar!, pizza → COMMON)
```

**Causa:**
- `customerPasswordComparable` só tira `\s . _ -` do meio.
- `readingsOf` (`customer-password-policy.ts:73`) troca `@` por `a` ("senha@123" vira "senhaai2e"), mas nunca o lê como **separador**.
- O corte de símbolo é só no fim.
- Sequência mais uma letra não é sequência.

`Senha@123` e `Mudar@123` são as senhas-padrão mais comuns de TI no Brasil.

**Correção:**
- acrescentar uma leitura que remove `[@#!$%*?&+]` em **qualquer** posição;
- acrescentar uma leitura "palavra base + até 4 dígitos ou um ano", que confere a base contra a lista;
- em `customerPasswordCheapWeakness`, tratar "sequência ou repetição + 1 caractere" no começo ou no fim como fraca;
- prender os 10 casos acima no `customer-password-policy.spec.ts`.

O teto de 10 tentativas por hora por telefone mais o captcha seguram a força bruta, então é *minor*. A lista existe justamente para o chute.

### m3 (minor): D5 nos registros antigos e no espelho do CRM

- **Registros antigos.** As contas de senha criadas entre 29/09 (produção) e o deploy da R1 gravaram `Customer.preferences = { marketingOptIn: true, … }` **sem** `marketingOptInUsable`. A migração não faz backfill do JSON.
  - `CustomersService.findAll`/`findOne` devolvem `...customer`, com o `preferences` cru (`customers.service.ts:105-108`, `:124-139`).
  - Hoje nenhum consumidor envia campanha: procurei em `services/*` e `apps/web`, e "Campanhas" da loja são banners.
  - Mas o contrato de D5 ("nenhuma campanha pode ler `marketingOptIn` sem ler `marketingOptInUsable`") vale só para quem ler `usable === true`. Quem ler `usable !== false` erra nesses registros.
- **Espelho contraditório.** `ensureCustomerBranchContact` (`store-customer-crm.ts:76-90`) grava `phoneVerified: false` **sempre**, mesmo para conta OTP, que tem `marketingOptInUsable: true`. É um registro que se contradiz.
- **Correção:**
  - uma migração de dados idempotente: `UPDATE "Customer" SET preferences = preferences || '{"marketingOptInUsable": false}' WHERE preferences->>'source' IN ('PUBLIC_CUSTOMER_PASSWORD','PUBLIC_CUSTOMER_ACCOUNT') AND NOT (preferences ? 'marketingOptInUsable')`;
  - gravar `phoneVerified: phoneVerifiedOf(account)` no espelho;
  - um único leitor exportado (`marketingUsableFromPreferences(json) => json?.marketingOptInUsable === true`) para todo consumidor futuro.

### m4 (minor, revisão de pagamento): F5 sem limite de estouro

O ramo de `coupons.service.ts:994-1024` aceita **todo** pedido pago acima do teto, desde que o cupom estivesse válido no envio.

O débito é no **aceite**, então numa loja de aceite manual todos os envios que chegam antes do primeiro aceite levam o último uso. Exemplo: "10 primeiros com 50%", divulgado, com 200 Pix pagos em 10 minutos; todos são honrados.

Não é invasão; é abuso de regra de negócio com dinheiro do dono.

**Correção:**
- um teto de estouro (por exemplo `max(1, ceil(maxRedemptions * 0.1))`) ou a reserva do uso no envio, que é o desenho alternativo que a R0 citou;
- quando o estouro passar disso, recusar (o fluxo de estorno de sempre) e acender alerta.

Fica com o revisor de pagamento.

### m5 (minor): `clientIpTrusted` é ausência de contraprova, por processo e por uma hora

`client-ip-trust.observer.ts:92`: "confiável" é ≥ 80% de amostras públicas e **nenhuma** de documentação nos últimos 60 minutos, por instância.

Com `TRUST_PROXY` confiando demais, um XFF forjado com IP **público** nunca aparece como documentação. A sonda do `deploy-railway.md` acusa o problema por uma hora e depois sai da janela, e o painel volta a dizer "confiável". O `GET config` cai numa réplica qualquer.

Hoje o sinal só escolhe uma frase (`welcome-rules.ts:346`, `CouponsBlock.tsx:243`), então é *minor*.

**Correção:**
- prender num teste que nenhum controle de segurança lê `clientIpTrusted` (só texto);
- guardar o último `documentation` visto por 24 h, em vez de 60 min.

### m6 (minor): `QUOTE_STALE` conta pelo código que o cliente declarou

`public-store.controller.ts` (`reportCouponRefusal`) chama `reportRefusalByCode(…, dto.confirmedCouponCode, 'QUOTE_STALE')`. O código vem do corpo do envio. Quem conhece um código pode mandar envios com a cotação velha e inflar o "por que não pegou" desse cupom. Os envios passam pelos tetos da loja.

Não há oráculo:
- a contagem é fire-and-forget e não muda a resposta;
- a chave é `tenant:cupom:dia:motivo`, sem cliente;
- a leitura exige `branch.manage` e confere cupom ∈ tenant+filial.

**Correção opcional:** contar `QUOTE_STALE` só quando o token da cotação **tinha** um cupom com o mesmo código. Ou aceitar o ruído e documentar.

---

## 2. O que foi atacado e segurou (com a evidência)

### 2.1 "Redefinir acesso" (c1, X9): o mecanismo

| Ataque | Resultado | Evidência |
|---|---|---|
| Adivinhar ou forçar o token | 256 bits (`randomBytes(32)`, base64url de 43); só o SHA-256 no banco; a rota de troca exige `^[A-Za-z0-9_-]{43}$` | `store-customer-password.service.ts:573`, `:412` |
| Reusar o link | CAS `consumedAt: null` com `id`+`tokenHash`+`expiresAt > now` na transação; depois da troca, **todos** os tokens da conta são consumidos | `:460-471`, `:501-508` |
| Usar depois de 30 min | `expiresAt` conferido na leitura e no CAS | `:420`, `:468` |
| Dois links vivos | A emissão consome todo `PASSWORD_RESET` aberto (e-mail ou equipe) | `:593-602` |
| Usar o link em outro tenant | `findFirst` e CAS com `tenantId = store.tenantId` | `:416`, `:462` |
| Usar o link da equipe como verificação de e-mail | `kind` no filtro; o CHECK do banco proíbe `staffIssued` fora de `PASSWORD_RESET` | `migration.sql` §2 |
| Ficar logado depois da troca | `StoreCustomerDeviceSession` e `StoreCustomerSession` revogadas, rotação apagada | `:481-500` |
| Emitir para conta apagada, sem senha ou de outra rede | 409/404; spec `:2175` | `:543-565` |
| Vazar o token em log ou trilha | A trilha só tem rota, `expiresAt` e slug; o interceptor não loga corpo | `:614-626`, `http-observability.interceptor.ts` |
| Vazar pelo recibo HTTP | `SkipHttpIdempotency(ONE_TIME_SECRET)` + `Cache-Control: no-store`; inventário fixado (357/66) | `store-customer-admin.controller.ts`, `http-idempotency-route-inventory.spec.ts` |
| Vazar pelo painel | Só na memória do cartão; some na troca de sessão e ao vencer; o `wa.me` vai **sem** texto; `command.run` não guarda resposta | `StorefrontAccountsBlock.tsx:146-163`, `:431`, `storefront-admin-command.ts` |
| Vazar pela URL da loja (Referer, log, telemetria) | Fragmento, não query; `captureCustomerAction` faz `replaceState` no `useLayoutEffect`, antes de qualquer rede; RUM só manda a **classe** da rota; `frame-ancestors 'none'` + `X-Frame-Options: DENY` | `customer-action.ts`, `App.tsx:258-259`, `rum.ts:281`, `serve.mjs:869` |
| Link apontando para origem `http` em produção | O fallback `PUBLIC_STORE_ORIGIN` passa pelo preflight `https` não local | `production-deploy-preflight.ts:675-764` |
| Quem emite | `customer.manage` (Dono e Gerente de fábrica), fixado no inventário de autoridade | `route-authority-inventory.spec.ts` |

**Resíduo aceito:** o histórico global do navegador pode guardar a URL do primeiro carregamento com o fragmento. Vale 30 min, uso único e morre na troca.

### 2.2 "Excluir minha conta" (c2): transporte e atomicidade

| Ataque | Resultado | Evidência |
|---|---|---|
| CSRF | Bearer no cabeçalho, nunca cookie; a ponte só emite o Bearer com `Origin` igual, `Sec-Fetch-Site` diferente de `cross-site` e `x-customer-csrf` | `customer-session-proxy.mjs:228-277` |
| Clickjacking | `frame-ancestors 'none'` e `X-Frame-Options: DENY` | `serve.mjs:869-870` |
| Repetição e rajada | `Throttle` 10/10 min por IP, `AccountThrottle` 3/h por conta, `RateLimitFailClosed`; lápide por CAS | `public-customer.controller.ts:440-457` |
| Apagar a conta de outro | `accountId` vem do guard da sessão; `tenantId` do `PublicStoreGuard` | `:467-472` |
| Exclusão parcial | Conta, sessões, endereços, tickets, avaliações, pontos e trilha numa transação só; o resto (carteira no PSP) é o monitor de sempre | `data-subject.service.ts:1127-1169` |
| Vazar a retenção legal | A rota pública não lista holds nem referência jurídica; spec `:2543` | `:1084-1089` |

O que **não** segurou está em B1 e m1.

### 2.3 Trava do "exigir conta" (c6, X8)

**Um atacante não consegue forçar o visitante:**
- `customerLoginAvailable(release)` lê só capacidades de configuração estática: env + captcha configurado (`release-capabilities.ts:664-719`). Nada em tempo de execução, nada vindo do pedido.
- A única rota de pedido (`POST /s/:slug/orders`) aplica `accountRequirementOf(...).effective` na pré-condição.
- O alerta sai só com `LOGIN_UNAVAILABLE` e sem `accountId`, fora da transação.
- O payload público traz o valor **efetivo**.

Resíduo já documentado pela integração: reCAPTCHA.

### 2.4 Contadores de recusa (c4)

**Isolamento e oráculo:**
- A chave é `coupon-refusals:v1:<tenant>:<cupom>:<dia>:<motivo>`, sem telefone, conta, IP ou código.
- A leitura confere `coupon ∈ tenant+filial` (404 igual ao inexistente).
- O `:id` passa por `ParseUUIDPipe`; `days` é inteiro de 1 a 7; exige `branch.manage`.
- `count` é fire-and-forget e falha aberto; `reportRefusalByCode` não é aguardado. Não há oráculo de tempo nem de resposta.
- A cardinalidade fica limitada a cupons existentes × 10 motivos × 8 dias.

O que sobra está em m6.

### 2.5 `coverFocal` e os novos campos do config (c3, c7)

**Escopo:**
- `get`/`update` usam `requireBranch(user)` + `tenantId`; `avgTicketCents30d` agrega por `tenantId`+`branchId`+`ACCEPTED`.
- O DTO tem `@IsInt @Min(0) @Max(100)` nos dois eixos, mais o CHECK no banco. A loja aplica por CSSOM (permitido pela CSP).
- `GET`/`PUT /v1/storefront/config` exigem `branch.manage`.

**Sem vazamento:**
- c7 (`minSubtotalCents`) só sai com conta logada e cupom **público**, cujo piso já aparece na aba Cupons para qualquer visitante (`coupons.service.ts:401-406`, `:793-798`).

### 2.6 Migração `20261002120000_loja_r1_conta_e_capa`

É aditiva:
- `ADD COLUMN … NOT NULL DEFAULT 50`: só metadado no PG ≥ 11;
- dois CHECKs `NOT VALID` + `VALIDATE`, em tabelas pequenas (`BranchSettings`, `StoreCustomerAuthToken`);
- uma coluna anulável.

Nenhum tipo muda e nenhum dado é reescrito. Instância antiga durante o rollout ignora as colunas novas. Um link da equipe consumido por instância antiga falharia (exigiria e-mail), e isso vale só pelos minutos do rollout.

### 2.7 Logs, i18n e permissões no painel

**Logs:**
- As linhas novas de log levam só `event` + `error.name` (`store_customer_password_inactivity_failed`, `store_customer_inactivity_notice_failed`, `coupon_refusal_counter_degraded`, `coupon_redeemed_over_cap_for_paid_order`).
- O e-mail de inatividade escapa todo valor (`escapeHtml`) e o assunto usa `headerSafe`. Não leva link de login nem token.
- Nenhum `console.*` novo na loja ou no painel.
- O e-mail de inatividade só vai para e-mail **confirmado**, e o texto não confirma conta para estranhos.

**Permissões no painel:**
- "Redefinir acesso", Exportar, Apagar e Encerrar ficam atrás de `canManageCustomers = permissions.includes('customer.manage')` (`StorefrontPanel.tsx:161`).
- Recusas e ponto focal herdam `branch.manage` da aba, e a API recusa independentemente.

**Gates:**
- Baseline `tenant-query-scoping`: `stock.service.ts` desceu de 11 para 10. Apertou.
- As 4 entradas novas da lista de isolamento são da conta da rede e todas levam `tenantId`.

### 2.8 Teto por filial: o que está certo

**Ordem e fechamento:**
- A reserva da filial vem **depois** do captcha: robô sem captcha não gasta a cota da loja.
- Com Redis degradado ela fecha, como os tetos irmãos.
- O alerta tem um patamar de aviso e outro de recusa, com `activeUntilMs`.

O que falta está em M1.

---

## 3. O que pedir antes do merge

1. **B1:**
   - no caminho do titular com telefone não provado, contar e redigir pedidos **pelo vínculo da conta**, nunca pelo telefone;
   - um spec de integração com `Order` de canal do mesmo número.
2. **M1:**
   - validar antes de reservar e contar só o cadastro que comitou;
   - com o teto estourado e "exigir conta" efetivo, aceitar visitante e alertar (motivo `REGISTRATION_CAPPED`);
   - **ou** uma decisão do dono, por escrito, de que a venda para cliente novo pode parar.
3. **M2:**
   - `phoneLast4` + `reason` na emissão;
   - auditoria do consumo;
   - aviso por e-mail (ou recusa) quando há e-mail confirmado;
   - frase de procedimento na UI;
   - **ou** uma decisão do dono, por escrito, aceitando o risco interno.
4. Os *minor* podem ir na R3. Exceção: m3, que precisa entrar antes de qualquer campanha que leia opt-in.
