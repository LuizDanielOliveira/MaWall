# Runbook — a conta do cliente da loja online (onda R1, 02/10/2026)

Para quem atende o restaurante (suporte MaWall ou o próprio dono) quando o
assunto é a **conta** do cliente na loja online: senha esquecida, número
ocupado por outra pessoa, pedido de exclusão, rajada de cadastros, "exigir
conta" que não está valendo, cupom que ninguém consegue usar.

Tudo aqui é pelo painel ou pela API autenticada. Nada exige acesso ao banco.

---

## 1. "Esqueci a senha e não tenho e-mail" — redefinir acesso

**Quando:** a pessoa não lembra a senha e não confirmou e-mail (o cadastro não
pede e-mail; a recuperação pelo "Esqueci a senha" só funciona com e-mail
confirmado).

**Como:**

1. Confira que é a pessoa (no balcão, ou ligando para o número da conta).
2. Painel → Configurações → Loja pública → Clientes → busque pelo **telefone
   completo, com DDD** (busca exata).
3. **Redefinir acesso** → o painel pede os **4 últimos dígitos do telefone que
   a pessoa disser** e o **motivo** (o que ela contou). Os dígitos não batem com
   a conta = recusa: é outra pessoa, ou outro número.
   - API: `POST /v1/storefront/accounts/:id/reset-access` (`customer.manage`)
     com `{ "phoneLast4": "1234", "reason": "esqueceu a senha, ligou da casa" }`
     → `{ resetUrl, expiresAt }`.
4. Mande o link **pela conversa com o número da conta** (o botão principal do
   painel abre o WhatsApp desse número). Mandar para outro número entrega a
   conta a quem estiver do outro lado — por isso essa opção fica escondida e
   avisada.
5. O link abre a loja direto em "criar senha nova". Vale **30 minutos** e **uma
   vez**. Gerar outro link mata o anterior.

O botão fica **desligado** quando a conta tem e-mail confirmado (a própria
pessoa recupera por "Esqueci a senha"; o suporte não precisa e não deve emitir
o link) e quando a conta entra só pelo código no celular.

**O que fica:** a conta, os pontos do Clube, o histórico de pedidos e os
endereços. **O que cai:** todas as sessões e aparelhos conectados, no momento
em que a senha nova é gravada.

**Respostas de recusa:**

| Código | O que quer dizer | O que fazer |
| --- | --- | --- |
| `CUSTOMER_ACCOUNT_WITHOUT_PASSWORD` (409) | a conta entra pelo código no celular, não por senha | nada a redefinir |
| `CUSTOMER_ACCOUNT_ALREADY_ERASED` (409) | a conta foi apagada | a pessoa cria uma conta nova |
| `CUSTOMER_ACCOUNT_SELF_RECOVERABLE` (409) | a conta tem e-mail confirmado | a pessoa usa "Esqueci a senha" na loja |
| `CUSTOMER_RESET_PHONE_MISMATCH` (400) | os 4 dígitos não são os do telefone da conta | confira o número com a pessoa; não emita |
| `CUSTOMER_RESET_REASON_REQUIRED` (400) | motivo vazio ou curto demais | escreva em poucas palavras o que a pessoa contou |
| `STOREFRONT_SLUG_REQUIRED` (409) | a filial não tem endereço de loja online | defina o endereço em Configurações → Loja pública |
| `CUSTOMER_RESET_ORIGIN_REQUIRED` (503) | a API não sabe o domínio da loja (`PUBLIC_STORE_ORIGIN`) | suporte MaWall: conferir a variável na Railway |

A trilha de auditoria registra `customer.account.access_reset_issued` com quem
emitiu, o motivo, a conferência de identidade (`identityCheck: LAST4_DIGITS`) e
até quando valia; e `customer.account.access_reset_completed` quando a senha
nova é gravada (com o IP do lado da loja só como hash). O token nunca aparece
na trilha nem no banco (só o SHA-256). Na loja, a conta passa a mostrar
"Senha redefinida pela loja em dd/mm, hh:mm" — quem não pediu percebe.

## 2. "Alguém cadastrou o meu número" — liberar este número

O telefone da conta com senha **não é verificado** (decisão de 30/09: senha em
vez de SMS). Se alguém ocupou o número de outra pessoa:

1. Confira que quem reclama é o dono do número (ligue para ele).
2. Painel → Clientes → conta da loja → busque o telefone → **Eliminar** (pede
   os 4 últimos dígitos e o motivo).
   - API: `DELETE /v1/storefront/accounts/:id` com
     `{ "confirmation": "<4 últimos dígitos>", "reason": "numero ocupado por terceiro" }`.
3. A conta vira lápide (o telefone é trocado por `#` + 15 hex) e o número fica
   **livre**: o dono de verdade se cadastra normalmente.

É a mesma eliminação LGPD — auditada, recusada se houver retenção legal ou
pedido em andamento com aquele telefone.

**Marketing:** enquanto o telefone não for verificado, o "quero receber
novidades" dessa conta fica gravado mas **não utilizável**
(`marketingOptInUsable: false`). Nenhuma campanha pode usar o opt-in sem ler
esse campo (decisão D5).

## 3. "Quero apagar a minha conta"

A própria pessoa faz pela loja: **Conta → Privacidade → Excluir minha conta**,
digitando `EXCLUIR` e, se a conta tem senha, a **senha atual** (um aparelho
esquecido aberto não basta para apagar a conta de alguém). Os pontos do Clube
somem; os pedidos ficam pelo prazo fiscal, sem o vínculo com a pessoa.

- API (sessão do cliente): `POST /public/v1/s/:storeSlug/me/erase` com
  `{ "confirmation": "EXCLUIR", "password": "..." }` → `{ erasedAt }`.
- Senha errada: `CUSTOMER_ERASURE_PASSWORD_MISMATCH` (400).
- Telefone **não verificado** (conta de senha): a exclusão apaga só os pedidos
  **feitos por aquela conta** (pelo vínculo do ticket), nunca os pedidos que
  outra pessoa fez com o mesmo número. Os pedidos por telefone que sobram ficam
  para o encarregado (a trilha registra `orderScope: ACCOUNT_LINK` e quantos
  ficaram).
- Recusas: `CUSTOMER_ERASURE_ORDER_IN_FLIGHT` (há pedido em andamento — espere
  terminar) e `CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD` (retenção legal; a loja
  diz só "fale com a loja", o motivo jurídico fica com o encarregado).

Contas paradas há **24 meses** (sem pedido, login ou sessão usada) são apagadas
sozinhas pelo relógio diário `store-customer.anonymize`. Quem confirmou o
e-mail recebe um aviso 30 dias antes.

## 4. Alerta "Muitos cadastros novos" / "Cadastros bloqueados"

A central operacional acende quando uma filial recebe cadastros de conta acima
do normal numa hora (padrão: aviso em **30/h**, recusa em **120/h**).

- **Aviso (amarelo):** se houve promoção, é ela. Se não, alguém pode estar
  criando contas em série com números de terceiros.
- **Bloqueio (vermelho):** quem tenta criar conta recebe
  `CUSTOMER_REGISTRATION_BRANCH_LIMIT` (429, "tente de novo em alguns minutos")
  até a hora virar. Quem já tem conta continua entrando e pedindo. Só conta
  **criada** entra na conta da hora (tentativa recusada por nome, e-mail ou
  telefone ocupado não gasta a cota).
- **Com "Exigir conta" ligado:** enquanto os cadastros estiverem bloqueados, a
  loja aceita pedido **como visitante** (cliente novo não teria como pedir) e o
  alerta "Exigência de conta suspensa" acende com o motivo
  `REGISTRATION_CAPPED`. A alavanca do dono, se quiser, é desligar "Exigir
  conta" em Configurações → Loja pública → Clientes.
- Ajuste (suporte MaWall, sem deploy de código):
  `CUSTOMER_REGISTRATION_BRANCH_ALERT_PER_HOUR` e
  `CUSTOMER_REGISTRATION_BRANCH_MAX_PER_HOUR` no serviço `api`.

## 5. Alerta "Exigência de conta suspensa"

A filial está configurada para **exigir conta**, mas o login de clientes está
fora **na plataforma** (por exemplo, captcha mal configurado — a capacidade de
login se desliga sozinha). Para a loja não ficar sem pedidos, os pedidos
entram **como visitante** e este alerta fica aceso (some 15 minutos depois do
último pedido nessa situação).

- Na loja: nada a fazer. Avise o suporte MaWall.
- No painel, `requireAccountBlockedReason` explica por que "exigir conta" não
  vale agora: `LOGIN_DISABLED` (o login de clientes desta filial está
  desligado — ligue-o), `LOGIN_UNAVAILABLE` (a plataforma está sem login) ou
  `REGISTRATION_CAPPED` (cadastros da filial bloqueados nesta hora — volta
  sozinho quando a hora vira).
- O painel **recusa ligar** "exigir conta" sem login
  (`STOREFRONT_REQUIRE_ACCOUNT_NEEDS_LOGIN`, 409). Com os cadastros
  bloqueados, ligar é permitido (a trava é de uma hora; a loja já degrada para
  visitante enquanto ela durar).

## 6. "Por que ninguém usa o meu cupom?"

`GET /v1/storefront/coupons/:id/refusals?days=7` (`branch.manage`) devolve as
recusas daquele cupom por motivo, nos últimos 1 a 7 dias:
`NOT_FIRST_ORDER`, `PER_PHONE_CAP`, `BELOW_MINIMUM`, `EXPIRED`, `NOT_STARTED`,
`INACTIVE`, `GLOBAL_CAP`, `WRONG_FULFILLMENT`, `QUOTE_STALE`,
`ACCOUNT_MISMATCH`. É contagem **por cupom**, nunca por cliente.

Leituras comuns:

- muito `BELOW_MINIMUM` → o mínimo do cupom está alto para o ticket da loja;
- muito `NOT_FIRST_ORDER` → o boas-vindas está sendo divulgado para quem já
  pediu;
- `QUOTE_STALE` → a pessoa confirmou o cupom e a conferência expirou antes do
  envio (a loja reconfere sozinha; nada foi cobrado).

O contador mora no Redis com 8 dias de validade e **falha aberta**: se o Redis
cair, a recusa do cupom continua igual e a contagem daquele período fica menor.

## 7. Decisões de engenharia registradas nesta onda

### 7.1 Teto global do cupom no aceite de pedido JÁ PAGO (F5)

O uso do cupom é debitado no **aceite**, não no envio. Dois clientes podiam
pagar com o último uso; o segundo aceite era recusado e o pedido pago ficava
parado até vencer e ser estornado. Agora, com cobrança `PAID`/`SETTLED` no
ticket, o aceite **honra o desconto congelado** e o contador passa do teto (o
estouro em voo — no máximo os pedidos pagos que correram juntos), com o log
`coupon_redeemed_over_cap_for_paid_order`. Pedido não pago continua recusado
no teto. Prova: `cupom-fecha-no-aceite.integration.spec.ts` (inclui a corrida
de dois aceites simultâneos).

### 7.2 Falha da carteira depois da reserva (m2) — NÃO alterada, e por quê

Pedido com cartão salvo: se a reconsulta do cartão no Mercado Pago
(`resolveSavedCustomer` → `wallet.authorizePayment`: três leituras GET) falha
**depois** da reserva da cobrança, a cobrança fica `PENDING` e a loja mostra
"verificando" até a conciliação/expiração, em vez de "use outro cartão".

Trocar isso por uma recusa tipada exigiria marcar a cobrança `FAILED` (ou
responder "use outro cartão" com ela `PENDING`). **Não é provável sem mudar o
trilho do dinheiro**:

- o kernel de idempotência entrega ao primeiro chamador e aos replays o MESMO
  recibo, de propósito — a fase 2 não sabe se é a primeira tentativa daquela
  cobrança;
- duas requisições com o mesmo `clientRequestId` podem chegar juntas à fase 2
  (o contrato de `chargeReservedCard` aceita isso e converge pela
  `idempotencyKey` do provedor); a que falha na leitura não sabe se a outra já
  enviou `createCardCharge`;
- não existe marca durável de "o provedor já recebeu a cobrança desta linha".
  Marcar `FAILED` com uma tentativa anterior em voo seria **cobrança perdida**
  (dinheiro capturado, pedido recusado, sem estorno automático); responder "use
  outro cartão" com ela `PENDING` poderia virar **cobrança dupla**.

O caminho comum já é tipado: o `preflightSavedCard` lê o cartão **antes** da
reserva e recusa com `CUSTOMER_CARDS_UNAVAILABLE`/`CUSTOMER_CARD_INVALID`. O
que sobra é a janela de um segundo entre o preflight e a fase 2. Para fechar de
verdade: uma coluna de tentativa no provedor (`providerAttemptedAt`, gravada
por CAS antes de `createCardCharge`) — mudança no manifesto de `payments/**`,
com revisão de pagamento própria.
