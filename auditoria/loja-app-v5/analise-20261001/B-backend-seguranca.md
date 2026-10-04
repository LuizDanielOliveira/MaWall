# B — Backend, segurança, dados e o que está ligado em produção

Analista: frente B (somente leitura do produto). Snapshot: worktree limpo `C:/Users/Luiz/Documents/GitHub/MaWall-analise-20261001` em `93a5a9d9` (delta real `1ed8e8ad..93a5a9d9`). Medições em 01/10/2026, entre 14:05 e 14:35 UTC. Caminhos `path:linha` são relativos a `restaurant-os/` dentro do worktree, salvo indicação.

> **Fato novo durante a análise:** a "atualização urgente pendente" (5 arquivos de senha no checkout principal) **já foi commitada e mesclada na `origin/main`**: `b15e1671 fix(menu): aceita senha de cliente com cinco caracteres` + merge `6a7196bd` (01/10 11:14 -03 = 14:14 UTC). Às ~14:25 UTC a produção ainda servia `93a5a9d9` (`https://pedir.mawall.com.br/version.json` e `https://restaurant-os.up.railway.app/version.json` → `"commit": "93a5a9d9…"`). Ou seja: **está na main, ainda não estava no ar** quando medi. A seção 5 trata dela.

---

## Resumo em uma tela

| # | Sev. | Título | Certo/Errado |
|---|---|---|---|
| B1 | **major** | Três rotas públicas novas (`auth/email/add`, `auth/session/refresh`, `auth/session/logout`) entraram sem passar pelos inventários de autenticação: 2 specs de segurança vermelhos na main | ERRADO |
| B2 | **major** | Senha mínima de 5 caracteres, sem lista de senhas proibidas (commit `b15e1671`, já na main) | ERRADO (decisão do dono, mas sem mitigação) |
| B3 | **major** | Telefone nunca é verificado: qualquer um registra o número de outra pessoa, ocupa o número, cria contato no CRM e grava opt-in de marketing em nome dela | ERRADO frente ao D8; aceito pelo dono em 01/10, sem mitigação |
| B4 | **major** | "Exigir conta antes de pagar" é uma parede sem trava: vale para TODOS os pedidos (dinheiro e mesa também) e não confere se o login existe; o login some sozinho se o captcha ficar mal configurado → loja que não aceita pedido nenhum | ERRADO (regra "config atrás de parede") |
| B5 | **major** | Esqueceu a senha e não tem e-mail confirmado (o padrão, porque o cadastro não pede e-mail) = conta perdida e telefone preso; numa loja que exige conta, a pessoa não consegue mais pedir | ERRADO |
| B6 | **major (NÃO VERIFICADO em produção)** | A ponte de cookie da loja chama a API pela URL pública e a API ignora `X-Real-IP`: é provável que todos os logins e cadastros apareçam com o MESMO IP, dividindo um teto da plataforma inteira (20 logins/10 min, 60 refresh/min) | PROVÁVEL ERRADO |
| B7 | **major** | A loja-piloto "design" está no ar com chave de PRODUÇÃO do Mercado Pago, Pix ligado e produtos "demonstrativos", endereço e telefone reais | A CONFIRMAR COM O DONO |
| B8 | minor | `store-appearance.spec.ts` não roda mais (`Reflect.getMetadata is not a function`) desde o `@Type(() => LoyaltyTeaserDto)` do PR #406 | ERRADO |
| B9 | minor | O cadastro revela se o telefone já tem conta (409 `REGISTRATION_UNAVAILABLE`), mesmo com login e recuperação uniformes | ERRADO (mitigado) |
| B10 | minor | Contas com senha ficam guardadas para sempre (sem relógio de inatividade) e não há "excluir minha conta" na loja (só pelo painel) | A REVER (LGPD) |
| B11 | minor | `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z`: essa parede cai sozinha hoje às 21:00 (BRT) | A VIGIAR |
| B12 | minor | Logo da loja "design" vem de `imgs.search.brave.com` (cache de busca de terceiros) | ERRADO (dado do tenant) |

Do lado certo (seção "O que deu CERTO"): as 8 migrations são aditivas e protegidas por CHECK e FK composta, o isolamento estático passa nos 3 scripts e a retenção/LGPD cobre todas as tabelas novas. A criptografia está correta: Argon2id forte, hash isca contra medição de tempo, token de recuperação de 256 bits, de uso único e guardado só como hash. O cookie é **primário** (ponte na própria loja, sem cookie de terceiros, então funciona no Safari/iOS), HttpOnly, `__Secure-`, SameSite=Lax, com CSRF por duplo envio + Origin + Sec-Fetch-Site e detecção de reuso do refresh. Nenhuma conta herda pedido, CRM ou conta OTP só pelo telefone. Nas sondas ao vivo, toda rota `/me*` deu 401 sem sessão e a mesa sem QR válido deu 404. O typecheck tem 0 erros e o lint budget passou.

---

## 1. As 8 migrations novas

Comando: `cat -n services/api/prisma/migrations/<m>/migration.sql` (as 8 lidas inteiras).

| Migration | O que faz | Aditiva? | Restrições | Observação |
|---|---|---|---|---|
| `20260930100000_contexto_duravel_do_pedido_na_mesa` | `PublicOrderTicket.tableSessionId` + CHECK (só com mesa e `DINE_IN`) + FK composta `(tenantId, branchId, tableSessionId)` → `TableSession` | sim (coluna nula) | CHECK + FK RESTRICT | ok |
| `20260930230000_customer_verify_provider` | 4 colunas Twilio Verify em `StoreCustomerOtp`, default `LOCAL` | sim | CHECK de formato `VA…`/`VE…` | adormecida (`PUBLIC_CUSTOMER_LOGIN=false`) |
| `20261001000500_customer_password_auth` | `passwordHash`, `recoveryEmail(+VerifiedAt)`, `passwordChangedAt`, `crmCustomerId` na conta; tabela `StoreCustomerAuthToken`; índice único `Customer(tenantId,id)` | sim | CHECK `passwordHash LIKE '$argon2id$%'`, CHECK `kind IN (VERIFY_EMAIL, PASSWORD_RESET)`, FK composta tenant+conta, `tokenHash` único por tenant | o índice único em `Customer` é criado sem `CONCURRENTLY` (trava escrita em `Customer` durante a criação; tabela pequena hoje) |
| `20261001002000_builder_size_pricing` | `ModifierGroup.builderRole` (default `STANDARD`) + `Modifier.priceMultiplierBps` (default 10000) | sim, preços existentes preservados | CHECK de forma (SIZE = 1 obrigatório; HALVES = 1..2 MAX_OF_SELECTED), multiplicador 2500..100000 | ok |
| `20261001003000_loyalty_reward_product` | `Coupon.rewardProductId` + FK composta + CHECK (só cupom FIXED, privado, uso único, preso à conta) | sim | ok | ok |
| `20261001004000_customer_payment_profile` | tabela `StoreCustomerPaymentProfile` (referência do cliente no MP, consentimento) | sim | FK composta, CHECK ambiente, único `(tenant, conta, merchant, ambiente)` | sem PAN/CVV |
| `20261001005000_customer_persistent_identity` | 2 flags em `BranchSettings` (default false), aviso de privacidade "apresentado" em conta e ticket, tabelas `StoreCustomerDeviceSession` e `StoreCustomerBranchContact`, + `INSERT` que leva adiante só a posse explícita 1:1 (`crmCustomerId`), nunca por telefone (linhas 54-60) | sim | CHECK de formato dos hashes (`^[a-f0-9]{64}$`), CHECK da rotação (`scoped:v%`), FKs compostas `NOT VALID` + `VALIDATE` | o data-migration é conservador e certo |
| `20261001010000_loyalty_teaser_presentation` | `BranchSettings.publicLoyaltyTeaser JSONB` + CHECK objeto | sim | ok | ok |

- **Reversibilidade:** não há migration de volta (Prisma), mas todas são aditivas e com default. O código anterior (`1ed8e8ad`) continua lendo o schema novo. Os CHECKs só restringem colunas novas.
- **Já aplicadas em produção:** é o que se deduz do fato de a API estar SUCCESS em `93a5a9d9` e `/api/health/ready` responder `"database":"connected"`. Não li `_prisma_migrations` (produção exige autorização), então isto é **dedução, NÃO VERIFICADO**.
- **Classificação de isolamento:** `services/api/prisma/tenant-isolation.contract.json:41-44, 87, 1489-1518, 1792-1811` lista as 4 tabelas novas, as relações compostas e as constraints. `node ./scripts/check-tenant-isolation.mjs` → `[tenant-isolation] OK: 192 models classified, 94 critical relations composite, 185 constraints validated by migration.` (exit 0).
- **Retenção da PII nova:** `services/api/src/data-retention/retention-policy.ts`
  - `:1289-1301` `StoreCustomerAuthToken`: DELETE em 2 dias.
  - `:1316-1328` `StoreCustomerBranchContact`: ARCHIVE_ONLY, 730 dias.
  - `:1329-1341` `StoreCustomerDeviceSession`: DELETE 30 dias depois de vencer.
  - `:1342-1357` `StoreCustomerAccount`: ARCHIVE_ONLY com `extraPredicate '"passwordHash" IS NULL AND "recoveryEmail" IS NULL'`, para nunca arquivar credencial.
  - `:1358-1372` `StoreCustomerPaymentProfile`.
  - O plano de offboarding (`tenant-offboarding-plan.ts:340-366`) e o lifecycle (`tenant-lifecycle.service.ts:554-555, 1116-1119`) incluem as tabelas.
  - A eliminação (`customers/data-subject.service.ts:1517-1535`) apaga `passwordHash`, e-mail, aviso e marketing, e põe uma lápide no telefone.
  - **CERTO.** Ver B10 para o único ponto aberto.

## 2. Modelo novo de identidade do cliente (auditoria de segurança)

Plano D8 (`auditoria/loja-app-v5/09-plan-v1.md:710`): OTP por SMS, login no escuro até existir provedor, tetos por IP, telefone, filial (30/h) e tenant (500/dia com alerta). A main tem **telefone + senha**, sem verificar o telefone. A mudança foi autorizada pelo dono em 01/10: "phone/password signup, no signup email, account required before payment" (`auditoria/loja-app-v5/ondas/repair-20261001-persistent-review.md:3`). Auditei o que entrou contra esse novo alvo.

### O que está certo (com evidência)
- **Hash:** Argon2id `memoryCost 65536 (64 MiB), timeCost 3, parallelism 1` (`services/api/src/public-store/customer/store-customer-password.service.ts:46-51`), acima do mínimo OWASP. O CHECK no banco aceita só `$argon2id$` (migration `…000500…:11-13`).
- **Contra medição de tempo e enumeração no login:** conta inexistente verifica um hash isca (`:188-196`). As recusas são uniformes (`CUSTOMER_CREDENTIALS_INVALID`, "Telefone ou senha incorretos") e o teto estourado também responde 401 igual (`:444`). A recuperação responde sempre `{accepted:true}`. A checagem "e-mail indisponível" é global e roda antes da busca da conta, então não revela se ela existe (`:234-252`).
- **Força bruta:**
  - Antes de qualquer Argon ou captcha, há reserva atômica no Redis por `ip:` (30/h) e por `phone:` (login 10/h, cadastro 5/h, recuperação 3/h), por tenant e por ação, com HMAC do sujeito (`:419-445`).
  - O teto por telefone vale em qualquer IP, o que barra o ataque distribuído contra um alvo.
  - Redis degradado → 503 (falha fechada, `:439-443`).
  - O captcha é exigido estritamente como `'passed'` (`:446-454`).
  - A capacidade `PUBLIC_CUSTOMER_PASSWORD_LOGIN` só resolve true com captcha ativo (`services/api/src/config/release-capabilities.ts`, diff: `captchaActiveFor(values)`), e a configuração do Turnstile agora exige hosts exatos (`PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES`).
- **Recuperação:** token de 32 bytes aleatórios, guardado só como `sha256`, com validade de 30 min (reset) ou 24 h (verificação de e-mail). O consumo é de uso único, por CAS dentro de transação com trava. A troca de senha revoga **todas** as sessões de dispositivo e de bearer e todos os tokens pendentes (`:329-417`). O link usa o *fragmento* da URL (`#customer-action=…&token=…`, `:577-581`), que não vai para servidor nem para Referer. A recuperação só existe para e-mail **confirmado** (`:247`, `:360-362`).
- **Sem tomada de conta por telefone:** o cadastro "Never adopt an OTP account, CRM row or guest order solely from a claimed phone" (`:103`). Uma conta OTP existente não pode ser "reivindicada" (409). O CRM só espelha associação explícita (`store-customer-crm.ts:94`). Pontos só nascem quando o telefone do pedido é o da conta (`loyalty/loyalty.service.ts:395`).
- **Sessão:**
  - O token é sempre gerado pelo servidor no login, então não existe fixação de sessão.
  - O acesso vive 15 min (`store-customer-device-session.service.ts:22`) e o dispositivo 365 dias, com rotação.
  - O refresh anterior reapresentado fora da janela de 30 s revoga a família inteira (detecção de reuso, `:252-280`).
  - O logout revoga dispositivo e bearers (`:381-423`).
- **Cookie entre origens (pergunta do orquestrador):** não é cookie de terceiros.
  - A loja (`pedir.mawall.com.br`) tem uma **ponte primária** (`apps/menu/customer-session-proxy.mjs`). Ela só aceita POST nas 5 rotas `auth/password/{login,register}`, `otp/verify` e `session/{refresh,logout}` (`:32-33`).
  - A ponte exige a Origin exata e `x-customer-session-transport: cookie-v1`. Ela também filtra os `Set-Cookie`: só passam os de nome certo, sem `Domain`, com `SameSite=Lax`, com `Secure` quando o nome tem `__Secure-`, e o refresh só passa se for `HttpOnly` com `Path=/api/public/v1` (`:84-98`).
  - O navegador grava o cookie no host da loja, ou seja, é **primário**. O ITP do Safari/iOS não bloqueia.
  - A API cria o cookie de refresh como `HttpOnly`, `Secure` em produção, `SameSite=lax`, `__Secure-mw_customer_refresh_<tenantRef>`, `path=/api/public/v1` (`store-customer-device-session.service.ts:86-100`).
  - O CSRF é duplo envio: cookie não HttpOnly + cabeçalho `x-customer-csrf` comparado em tempo constante + hash do CSRF no banco, mais a checagem de Origin pública e de `Sec-Fetch-Site != cross-site` (`:44-56`, `:123-135`, `:246`).
  - As rotas de pedido e PSP continuam com `credentials: "omit"` (`apps/menu/src/api.ts:1238, 1372, 1406`).
  - **CERTO.** O Set-Cookie real não foi observado (seria preciso um POST, que está fora do escopo de leitura) → atributos verificados **no código**, não ao vivo.
- **Carteira (cartões salvos):**
  - O cliente no MP só é aceito se o `metadata.mawall_store_customer_profile` bater com o perfil e o e-mail também bater (`payments/mercadopago-wallet.client.ts:88-99`). Isso impede adotar o cliente MP de outra pessoa pelo e-mail.
  - Exige e-mail **confirmado** (`store-customer-wallet.service.ts:286-296`), limita a 5 cartões e não guarda PAN/CVV.
  - O controle por filial `publicCustomerSavedCardsEnabled` tem default false.
- **Isolamento de tenant (scripts pedidos):**
  - `node ./scripts/check-public-store-isolation.mjs` → `89 arquivos, 378 queries analisadas, 0 violacoes … OK — baseline zero mantido.` (exit 0)
  - `node ./scripts/check-tenant-isolation.mjs` → `OK: 192 models classified, 94 critical relations composite, 185 constraints validated by migration.` (exit 0)
  - `node ./scripts/check-tenant-query-scoping.mjs` → `2920 queries tenant-scoped analisadas … OK — nenhuma query nova sem tenantId.` (exit 0)
- **LGPD:**
  - Há exportação e eliminação mediadas pelo painel e auditadas (`store-customer-admin.controller.ts:66-88`). A exportação exclui hashes e referências seladas (review `repair-20261001-persistent-review.md:23`).
  - O cadastro registra o aviso **apresentado**, separado do consentimento afirmativo, sem fabricar consentimento (`store-customer-password.service.ts:94-97, 110-121`). O marketing é opt-in explícito.

### O que está errado ou é arriscado → achados B2, B3, B5, B6, B9, B10 (detalhes abaixo).

## 3. Flags LIGADAS em produção: o que um visitante anônimo vê

Sondas só com GET em `https://intelligent-charm-production-277c.up.railway.app/api/public/v1/s/design…` (01/10 ~14:15 UTC):

| Rota | Status | O que expõe |
|---|---|---|
| `GET /s/design` | 200, 5610 B | `capabilities.customerPasswordLogin=true`, `customerOtpLogin=false`, `table=true`, `coupon=true`, `couponsList=true`, `loyalty=true`. `captcha.provider="turnstile"` + siteKey pública. `onlinePayment.card.provider="mercadopago"`, `environment="production"`, `publicKey="APP_USR-…"` (chave pública, ok). `pix="offered"`. `requireCustomerAccountBeforePayment=true`. `tenantRef` (hash, não o UUID). `loyaltyTeaser` completo. `welcomeCoupon BEMVINDO10 30%` |
| `GET /s/design/menu` | 200, 49467 B | cardápio com builder ("Meio a Meio", "Produto demonstrativo da Design") |
| `GET /s/design/branches` | 200 | 1 filial, coordenadas |
| `GET /s/design/coupons` | 200 | `BEMVINDO10` (30%, primeiro pedido) e `10DO10` (15%), públicos por desenho |
| `GET /s/design/session` | 200 | `cartSession` (base64 com `tenantId`/`branchId` em claro: **pré-existente**, de 03/09, fora deste delta) |
| `GET /s/design/me`, `/me/cards`, `/me/loyalty` | 401 `CUSTOMER_SESSION_INVALID` | nada sem sessão ✔ |
| `GET /s/design/table/AAAA…(43)` e `/table/x` | 404 "Mesa não encontrada" | ✔ |
| `GET /s/design/auth/password/login` (API) | 404 `Cannot GET` | não existe rota GET de descoberta de auth ✔ |
| `GET https://pedir.mawall.com.br/api/public/v1/s/design` | 404 `CUSTOMER_SESSION_ROUTE_NOT_FOUND` | a ponte não serve nada fora das rotas de auth ✔ |
| `GET https://pedir.mawall.com.br/api/public/v1/s/design/auth/password/login` | 405 `CUSTOMER_SESSION_METHOD_NOT_ALLOWED` | ✔ |

- **Mesa sem QR:** o pedido de mesa exige o hash de um `TableQrToken` **ativo** da própria mesa, a sessão da mesa ABERTA e a conta da mesma sessão, revalidados depois das travas (`services/api/src/public-store/public-order-table-binding.ts:11-85`). Um token aleatório dá 404. **Não dá para pedir na mesa sem o QR. CERTO.**
- **PUBLIC_COUPON:** lista cupons públicos, como desenhado. O cupom de boas-vindas continua "por telefone/primeiro pedido" e não por conta, então criar contas falsas não multiplica o desconto além do que já existia.
- **Inventários de rotas:** **inconsistentes** → B1.

## 4. Gates rodados no worktree

| Comando (Node 22.23.3 portátil) | Resultado |
|---|---|
| `cd services/api && node ./node_modules/typescript/bin/tsc --noEmit -p tsconfig.build.json` | **exit 0**, sem erro (56,9 s) |
| `cd services/api && node --max-old-space-size=4096 ./scripts/lint-budget.mjs` | **PASS**: `divida total: 880`, todas as regras no teto (ex.: `require-await 285/285`) |
| `cd services/api && node ./node_modules/jest/bin/jest.js --config ./test/jest-unit.json --runInBand "src[\\/](public-store\|auth)[\\/]"` | **exit 1**: `Test Suites: 4 failed, 95 passed, 99 total` / `Tests: 3 failed, 1494 passed, 1497 total` (107 s) |

As 4 suítes vermelhas:
1. `public-store/payment-rail-freeze.spec.ts`: `services/api/src/payments/** mudou: 47 arquivo(s) (esperava 46)`. Isto confirma a medição do orquestrador. O arquivo a mais é `payment-profile-recovery.ts`. O critério funcional de pagamento é de outra frente.
2. `public-store/store-appearance.spec.ts`: **a suíte nem roda** (B8).
3. `auth/route-authority-inventory.spec.ts`: +3 rotas (B1).
4. `auth/route-authentication-contract.spec.ts`: +3 rotas (B1).

Conclusão do processo: **a main `93a5a9d9` (e `6a7196bd`) não passa no `gate:local --required`**, porque essas specs fazem parte da bateria unitária da API. Os merges #405 e #406 não foram provados localmente como manda a regra da casa (o repositório não tem Actions).

## 5. A atualização "pendente" (senha de 5 caracteres): agora JÁ ESTÁ NA MAIN

`git -C C:/Users/Luiz/Documents/GitHub/MaWall status --short` → limpo para esses arquivos. `git log` → `6a7196bd Merge senha mínima de cinco caracteres` e `b15e1671 fix(menu): aceita senha de cliente com cinco caracteres`, ambos em `origin/main`. **Não estavam em produção às ~14:25 UTC** (version.json = `93a5a9d9`). O deploy pode ter entrado depois; **NÃO VERIFICADO**.

O que muda (`git show b15e1671`, 9 arquivos, +380/−22):
- **API:** em `dto/store-customer-password.dto.ts`, um validador novo `PublicCustomerPasswordLength` (5..128 pontos de código, via `Array.from`) substitui `MinLength(12)` em login, cadastro, reset e prova para adicionar e-mail. Em `store-customer-password.service.ts:459-466`, `hashPassword` passa a contar pontos de código e mudam os textos.
- **Loja:** `PasswordLogin.tsx` e `VerifiedAccountScreen.tsx` validam 5..128 e removem `minLength/maxLength` dos `<input>`. O texto vira "Mínimo de 5 caracteres."
- **Testes:**
  - `customer-persistent-contract.spec.ts` ganhou 4 DTOs × 9 aceitos/9 recusados (inclui emoji e seletor de variação).
  - O `store-customer.integration.spec.ts` ganhou 2 casos.
  - Também mudaram os `customer-*.behavior.test.ts`.
- **Release:** `RELEASE_TRIGGER.md` mudou para `2026-10-01-3-senha-cliente-minimo-cinco` (7 serviços no mesmo SHA).

Avaliação:
- **Corretude:** as regras da tela e do servidor batem, e a contagem por ponto de código evita a divergência entre UTF-16 e o que o usuário vê. Contas com senha antiga continuam funcionando (o Argon verifica qualquer tamanho dentro de 5..128; antes era 12..128, então nenhuma senha existente fica fora do intervalo). Não há migração. **Seguro de publicar do ponto de vista funcional.**
- **Segurança:** ver B2 (é o ponto fraco). Não normaliza Unicode (NFC). Uma senha com acento digitada no iOS e depois no Android pode não bater: caso raro, minor.
- **Não rodei** as specs desse commit: ele está no checkout principal (proibido escrever) e não está no worktree de análise. **NÃO VERIFICADO por mim.** O commit **não** corrige B1 nem B8, então a bateria unitária continua vermelha.
- **Antes de considerar fechado:** acrescentar uma lista curta de senhas proibidas (B2), corrigir B1/B8 e vigiar a Railway até os 7 serviços mostrarem `6a7196bd`.

---

## Achados detalhados

### B1 — major — Rotas públicas novas fora dos inventários de autenticação (2 specs de segurança vermelhos)
- **Evidência:** a saída do jest acima. Nos dois specs, o `Received` tem 3 entradas a mais:
  `"POST /public/v1/s/:storeSlug/auth/email/add | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard"`, `…/auth/session/logout`, `…/auth/session/refresh` (`services/api/src/auth/route-authority-inventory.spec.ts:1138`, `route-authentication-contract.spec.ts:433`). Rotas declaradas em `services/api/src/public-store/customer/public-customer-password.controller.ts:83, 102, 123`. Origem: `git log -S "auth/session/refresh"` → `69fca707 feat(storefront): conta persistente por telefone e checkout preparado` (PR #405, 01/10 03:45 -03).
- **Certo/errado:** ERRADO. O inventário é a catraca que obriga a revisar cada rota anônima (memória "Autenticação fail-closed"). As rotas em si parecem corretas (refresh e logout exigem cookie + CSRF + Origin, e `email/add` exige sessão + senha atual), mas foram ao ar sem passar pela catraca e deixaram a bateria vermelha.
- **Recomendação:** revisar as 3 rotas e acrescentá-las aos dois inventários num PR pequeno, provado com `gate:local --required`. Passar a exigir esse gate antes de cada `gh pr merge`.

### B2 — major — Senha mínima de 5 caracteres sem lista de senhas proibidas
- **Evidência:**
  - `b15e1671`: `characterCount >= 5 && characterCount <= 128` no DTO e em `hashPassword`.
  - O teste aceita explicitamente `'12345'` e `'aaaaa'` (`customer-persistent-contract.spec.ts`, diff).
  - O teto de tentativas por telefone é 10/h (`store-customer-password.service.ts:184`), ou seja, 240 tentativas/dia contra um alvo.
  - O que uma conta invadida entrega: nome, telefone, **endereços completos**, histórico de pedidos e pontos resgatáveis (`POST /me/loyalty/redeem/:rewardId`).
- **Certo/errado:** a decisão é do dono (registrada em `RELEASE_TRIGGER.md` "sem exigir maiúsculas, números ou símbolos"). Mas sem mitigação fica abaixo de qualquer referência (NIST 800-63B pede mínimo de 8 e checagem contra lista de senhas comprometidas). O vazamento de endereço é incidente LGPD.
- **Recomendação:** manter a regra "fácil" que o dono quer e bloquear o óbvio: uma lista local das ~1.000 senhas mais comuns no Brasil (`123456`, `12345`, `senha`, `abcde`…), senha igual ao telefone ou a pedaço dele, e senha com caractere único repetido. Considerar subir o mínimo para 6, igual ao padrão de PIN de banco.

### B3 — major — Telefone não verificado: ocupação de número, CRM poluído e opt-in de marketing de terceiros
- **Evidência:**
  - Em `store-customer-password.service.ts:104-124`, o cadastro cria `Customer` com o telefone informado, `phoneVerified: false`, e `marketingOptIn`/`marketingConsentAt` conforme o corpo.
  - O índice único `@@unique([tenantId, phoneE164])` (`prisma/schema.prisma:8723`) faz quem cadastra primeiro **ficar dono do número** no tenant.
  - O cadastro não tem teto por filial nem por tenant (o D8 previa `publicOtpHourlyCap` 30/h e 500/dia com alerta, `09-plan-v1.md:710`). Só existem IP 30/h e telefone 5/h, mais o captcha.
  - A regra de pontos ainda se justifica por "o próprio número verificado" (`loyalty/loyalty.service.ts:57-59`), mas nada mais verifica o número.
- **Certo/errado:** ERRADO frente ao D8. A troca foi aceita pelo dono em 01/10, mas sem mitigação. Riscos concretos:
  - (a) Alguém registra o número de outra pessoa. Ela nunca consegue criar a própria conta naquela rede e, com "exigir conta antes de pagar", **não consegue pedir** (B4/B5).
  - (b) O CRM do restaurante passa a ter contatos com opt-in de marketing que o dono do número nunca deu. Se algum dia sair campanha por WhatsApp ou SMS para esse CRM, ela é envio sem consentimento.
  - (c) Cadastro em massa com captcha resolvido por fazenda pagante.
- **Recomendação:**
  - Marcar opt-in de marketing como **não utilizável** enquanto `phoneVerified=false`, e documentar isso no CRM.
  - Pôr teto por filial e por tenant no cadastro, com alerta, como o D8 previa.
  - Planejar a verificação de telefone (o Twilio Verify já está preparado na migration `…230000…`) como segundo passo antes de qualquer canal de marketing.
  - Dar ao atendente um fluxo "liberar este número" (hoje só existe a eliminação, que apaga pontos e histórico).

### B4 — major — "Exigir conta antes de pagar" sem trava cruzada (parede que derruba a loja)
- **Evidência:**
  - O servidor recusa **qualquer** pedido novo da filial sem conta: `services/api/src/public-store/public-store.controller.ts:1331-1343` (`publicRequireCustomerAccountBeforePayment && (!accountId || !v5 || !dto.customerContextRef)` → 401 `CUSTOMER_SESSION_REQUIRED`). A regra vale para retirada em dinheiro e para **mesa**, não só para pagamento online.
  - O payload público expõe a flag sem consultar a capacidade (`:797-798`).
  - O admin grava a flag sem conferir login ligado nem captcha (`storefront-admin.service.ts:1254-1258`; o DTO `update-storefront.dto.ts:581-583` é só `@IsBoolean`).
  - A capacidade `PUBLIC_CUSTOMER_PASSWORD_LOGIN` resolve **false sozinha** se a configuração do captcha ficar inválida (por exemplo, `PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES` errado), e o Turnstile fora do ar faz `admit` recusar todo cadastro e login (`store-customer-password.service.ts:446-454`).
  - O cliente bloqueia o envio pela mesma flag (`apps/menu/src/App.tsx:1793`).
  - A loja "design" está assim hoje (`requireCustomerAccountBeforePayment = true`, `fulfillment.table = true`).
- **Certo/errado:** ERRADO pela regra da casa "config atrás de parede vence sozinha". Basta uma variável errada ou uma queda do Cloudflare para a filial ficar com **zero pedidos**, e o cliente vê "Entre na sua conta" sem conseguir entrar.
- **Recomendação:**
  - No servidor, só aplicar a exigência quando a capacidade de conta estiver resolvida true (senão, cair para visitante e registrar alerta).
  - No admin, recusar ligar a exigência sem login disponível e mostrar o motivo.
  - Decidir com o dono se a exigência vale para mesa e dinheiro, ou só para pagamento online, que é o que o nome promete.

### B5 — major — Senha esquecida sem e-mail confirmado = conta e telefone perdidos
- **Evidência:**
  - O cadastro não pede e-mail ("no signup email", `repair-20261001-persistent-review.md:3`; `dto.email` é opcional).
  - A recuperação só procura conta com `recoveryEmailVerifiedAt: { not: null }` (`store-customer-password.service.ts:242-251`) e responde `accepted` sem fazer nada nos outros casos.
  - O telefone é único por tenant (`schema.prisma:8723`): um cadastro novo dá 409.
  - A única saída é o restaurante **eliminar** a conta (`data-subject.service.ts:1517-1535`: lápide no telefone, `pointsBalance: 0`).
  - A tela diz "A recuperação será enviada ao e-mail que você confirmou na conta" (`apps/menu/src/screens/PasswordLogin.tsx`), sem dizer o que fazer quando não há e-mail.
- **Certo/errado:** ERRADO para o objetivo "não pode parar de funcionar". Com a senha de 5 caracteres o cliente esquece menos, mas quem esquece fica preso. Numa loja que exige conta, essa pessoa não compra mais.
- **Recomendação:**
  - Mostrar na hora do esquecimento uma saída honesta: "fale com a loja", com o WhatsApp da loja.
  - Dar ao atendente "redefinir acesso" (revogar a senha e manter pontos e histórico, com nova senha definida pelo cliente via link de uso único entregue pelo próprio atendente), em vez de só "eliminar".
  - Incentivar o e-mail opcional logo após o primeiro pedido.
  - Se possível, recuperação por SMS quando o Twilio estiver provado.

### B6 — major (NÃO VERIFICADO em produção) — Provável balde único de IP para login, cadastro e refresh via ponte
- **Evidência (código):**
  - A ponte chama `${STOREFRONT_API}` = `STOREFRONT_API_URL ?? VITE_API_URL` (`apps/menu/serve.mjs:82-88`), que exige `https:` salvo loopback (`customer-session-proxy.mjs:106-120`). Na prática é a **URL pública** da API, passando de novo pela borda da Railway.
  - A ponte envia `x-real-ip`/`x-forwarded-for` com o IP do cliente (`:171-175`), mas **a API nunca lê `x-real-ip`**: `grep -rni "x-real-ip" services/api/src | wc -l` → `0`.
  - A API usa `req.ip` com `trust proxy` = lista de CIDR (`api.bootstrap.ts:36-42`, `config/trust-proxy.ts`). Do lado da API, o par que chega da borda é o IP de **saída** do serviço da loja.
  - Os tetos usam esse IP:
    - Throttler global com chave `controller+handler+IP`, **sem tenant** (`rate-limit/redis-throttler.storage.ts:265-271`): login 20/10 min, cadastro 10/10 min, refresh 60/min, logout 30/min (`public-customer-password.controller.ts:74, 93, 137-185`).
    - Cota `ip:` de 30/h por tenant e ação (`store-customer-password.service.ts:429-445`).
- **Consequência, se confirmado:** a plataforma inteira teria ~20 logins por 10 min e ~60 renovações de sessão por minuto. Cada cliente renova a cada 15 min, o que dá ~900 clientes ativos simultâneos **somando todas as lojas**. Acima disso, 429 e "não foi possível entrar". O teto por telefone continua protegendo contra força bruta.
- **Por que não verifiquei:** confirmar exige um POST de login real ou ler `TRUST_PROXY` e os logs na Railway. As duas coisas estão fora da minha autorização (sem POST e sem leitura de produção).
- **Recomendação:**
  - Medir antes de tudo: dois logins de redes diferentes e conferir nos logs da API se o `ipRef` (ou o tracker) é o mesmo.
  - Se for, há duas saídas. (1) Chamar a API pela rede privada da Railway e incluir o CIDR privado da loja em `TRUST_PROXY`, para que o `X-Forwarded-For` montado pela ponte seja honrado. (2) Ou uma rota de borda que leia um cabeçalho assinado (HMAC com segredo compartilhado) com o IP do cliente.
  - Não aumentar os tetos às cegas.

### B7 — major (a confirmar com o dono) — Loja-piloto "design" vendendo de verdade
- **Evidência:**
  - `GET /api/public/v1/s/design` → `onlinePayment.card.environment="production"`, `card.publicKey="APP_USR-6341c2a3-…"`, `pix="offered"`, `requiredAboveCents=100`.
  - `addressLabel="Rua Francisco Furlan 111, Sorocaba…"`, `contactPhone="15991241933"`, `network.name="Fishop Peixaria"`.
  - O cardápio diz "Produto demonstrativo da Design" (`GET …/menu`).
  - O cupom `BEMVINDO10` de 30% e o `10DO10` estão públicos.
- **Certo/errado:** se a "design" é só vitrine do design, um visitante real pode pagar de verdade por um produto de demonstração. Se é loja real do Fishop, os textos "demonstrativo" estão errados.
- **Recomendação:** o dono confirma a intenção. Se for piloto, desligar Pix e cartão online da filial (ou marcar a loja como "demonstração" e tirar dos buscadores), e manter os dados de contato reais só se a loja atender de fato.

### B8 — minor — `store-appearance.spec.ts` não roda mais
- **Evidência:** `TypeError: Reflect.getMetadata is not a function` em `public-store/dto/update-storefront.dto.ts:39` (o `@Type(() => LoyaltyTeaserDto)` novo, `git log -S` → `e0b5f744`, PR #406). O spec importa o DTO sem `reflect-metadata` (`store-appearance.spec.ts:21-27`) e `test/unit-env.ts` não o carrega. Em produção o Nest carrega o polyfill, então **o runtime não quebra**. Quem perde é a prova.
- **Recomendação:** `import 'reflect-metadata';` no topo do spec (ou em `test/unit-env.ts`) e rodar de novo.

### B9 — minor — O cadastro revela se o telefone já tem conta
- **Evidência:** `store-customer-password.service.ts:157-166`: P2002 → 409 `REGISTRATION_UNAVAILABLE` "Tente entrar ou recuperar sua senha". Login e recuperação são uniformes; o cadastro não é.
- **Certo/errado:** é inerente ao "telefone único sem verificação". A mitigação existente (captcha + 5/h por telefone + 30/h por IP) é razoável.
- **Recomendação:** aceitar o risco por escrito, ou responder 202 uniforme e mandar o resultado por SMS quando houver verificação de telefone.

### B10 — minor — Retenção sem prazo para contas com senha; sem autoexclusão
- **Evidência:** `retention-policy.ts:1342-1357`: contas com senha ficam "até eliminação solicitada ou encerramento do tenant". O mesmo vale para endereços (`:1282-1286`). Não há rota pública de exclusão (`public-customer.controller.ts` só tem `me`, `addresses` e `orders`). A eliminação é pelo painel (`store-customer-admin.controller.ts:76`).
- **Recomendação:** definir um prazo de inatividade (ex.: 24 meses sem login → anonimizar, com aviso) e oferecer "Excluir minha conta" na tela de privacidade da loja, que já existe (`VerifiedAccountScreen.tsx`, painel `privacy`).

### B11 — minor — A parede do rastreio v5 cai sozinha hoje à noite
- **Evidência:** a flag de produção `TRACKING_V5_KEYS_EMIT_AFTER=2026-10-02T00:00:00Z` (21:00 BRT de 01/10). Regra em `public-store/public-order-tracking.ts:486-510`: a partir desse instante, a API manda as chaves novas também para quem não pediu `view=v5`.
- **Certo/errado:** está como desenhado (D30). Mas é exatamente o tipo de config que "vence sozinha".
- **Recomendação:** às 21:00 BRT, abrir um rastreio com um bundle antigo, se existir, e um com o atual, e conferir que nenhum dá `trackError`. Deixar alguém de olho na Railway nessa janela.

### B12 — minor — Logo da "design" vem de cache de busca de terceiros
- **Evidência:** `logoUrl = "https://imgs.search.brave.com/UHnLGqM8v18…"` no `GET /s/design`.
- **Recomendação:** subir o logo pelo upload de mídia do painel. Hotlink de cache do Brave pode sumir e carrega imagem de terceiro.

---

## O que deu CERTO (com evidência)

1. **Migrations aditivas e defensivas.** As 8 só acrescentam colunas e tabelas, com default. São 14 CHECKs novos com `VALIDATE`. Todas as relações das tabelas novas usam FK **composta por tenant**. O data-migration de `StoreCustomerBranchContact` leva adiante apenas a posse explícita 1:1 e nunca casa por telefone (`…005000…/migration.sql:54-60`).
2. **Isolamento:** os 3 scripts passam (números na seção 2) e as 4 tabelas novas estão no contrato `tenant-isolation.contract.json`.
3. **Retenção, offboarding e LGPD** cobrem toda a PII nova. O arquivamento genérico **exclui contas com hash de senha**, para não copiar credencial para arquivo (`retention-policy.ts:1353`). A eliminação zera senha e e-mail e põe lápide no telefone.
4. **Criptografia e protocolo:** Argon2id 64 MiB/t=3, hash isca, recusas uniformes no login e na recuperação. O token de recuperação tem 256 bits, fica só como hash, vale 30 min, é de uso único por CAS, revoga todas as sessões e viaja no fragmento da URL.
5. **Força bruta com teto por telefone independente de IP**, falha fechada sem Redis, e captcha estrito (`'passed'`) atrás de uma capacidade que exige captcha bem configurado com hosts exatos.
6. **Cookie bem feito para lojas em outra origem:** a ponte primária evita cookie de terceiros (Safari/iOS ok) e só deixa passar 5 rotas e só cookies com os atributos certos. A API exige Origin + `Sec-Fetch-Site` + CSRF por duplo envio e detecta reuso do refresh. As rotas de pedido e PSP continuam `credentials: "omit"`.
7. **Sem tomada de conta por telefone:** nenhuma conta herda pedido, CRM ou conta OTP antiga só por informar o número. Os pontos exigem telefone do pedido = telefone da conta.
8. **Carteira MP:** a posse do cliente no PSP é provada por metadata + e-mail, exige e-mail confirmado, não guarda PAN/CVV e tem controle por filial desligado por padrão.
9. **Superfície anônima ao vivo:** `/me*` dá 401, mesa sem QR dá 404, não há rota GET de auth e a ponte da loja recusa tudo que não é POST de auth (sondas na seção 3).
10. **Qualidade estática:** o typecheck da API tem 0 erros e o lint budget passa (dívida 880, todas as regras no teto).

## Itens explicitamente NÃO VERIFICADOS
- Atributos reais do `Set-Cookie` em produção e o comportamento do IP do cliente através da ponte (B6), porque ambos exigiriam POST.
- Migrations aplicadas em produção (deduzido do SUCCESS da API e do health "connected"; não li `_prisma_migrations`).
- Valores de `TRUST_PROXY`, `CUSTOMER_ACCOUNT_PUBLIC_ORIGIN` e `MAIL_PROVIDER_SECRET_REF` em produção. Sem eles a recuperação por e-mail responde 503 `MAIL_UNAVAILABLE` (`store-customer-password.service.ts:236-241`).
- Specs do commit `b15e1671` (não rodadas por mim) e o deploy de `6a7196bd`.
- Exigência de CVV no pagamento com cartão salvo (depende do Brick do MP; o servidor só confere o token).
