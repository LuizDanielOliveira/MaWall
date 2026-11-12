# Inventário de dados pessoais — tabela, campo, base legal, prazo, acesso

## Ajustes do pedido: quem aprovou e o motivo escrito — 11/11/2026

`ApprovalGrant` guarda o comprovante de uso único da aprovação do gerente na tela do caixa: `approverUserId`, `approverName` (nome copiado) e `requestedByUserId`, mais ação, valor e validade (300 s). Só o hash do comprovante é gravado. A linha fica como evidência de quem autorizou dinheiro, junto da trilha `auth.approval_*`.

`Bill` (`discountNote`, `discountApprovedByName`, `serviceNote`, `serviceApprovedByName`), `Order` (`discountNote`, `discountApprovedByName`) e `DeliveryOrder` (`feeOverrideNote`, `feeApprovedByName`) copiam o nome de quem aprovou o ajuste e o motivo escrito (`OUTRO`), para a comanda, a conta impressa e o relatório de descontos.

Saídas: a anonimização do funcionário (`user-data-subject.service.ts`) troca o nome copiado dele, por id, nas quatro tabelas; o encerramento da conta redige os nomes e os motivos escritos (`tenant-offboarding-plan.ts`). Sem prazo por relógio: conta, pedido e comprovante são evidência financeira.

## Declaração de recebimento do garçom — 17/10/2026

`BillReceiptDeclaration` guarda `declaredBy`, `declaredByName`, `reviewedBy`, `reviewedByName`, `note`, `proofReference` e `reviewNote`. Os identificadores e nomes registram quem informou e quem conferiu; as observações e a referência externa podem conter dados pessoais residuais. A referência é texto do comprovante externo. Não há upload de arquivo nesse fluxo; o campo não deve receber números de cartão nem credenciais bancárias.

A política `bill-receipt-declaration` usa a classe **AUDIT**, **1.825 dias para arquivo** e **ARCHIVE_ONLY**, como `DeliveryDoorDeclaration` e `DeliveryRunReceiptRevision`. Esse prazo técnico não autoriza exclusão automática. No encerramento anonimizado da conta, a declaração e a conferência ficam **PRESERVE**: autoria, comprovante e motivo sustentam a evidência do recebimento, inclusive quando recusado. A decisão segue a guarda já aplicada ao motivo financeiro `DeliveryRunReceiptRevision.countReason`; o relatório de encerramento enumera expressamente os sete campos que permanecem, sem afirmar que foram eliminados. A versão da política é `2026-10-17.v21`.

A leitura exige `bill.view` no tenant e na filial atuais; informar recebimento exige também `bill.request_payment`. A declaração não altera o saldo pago. Conferência e baixa permanecem na autoridade financeira do caixa. Texto pessoal não é copiado para eventos ou auditoria; o recibo de idempotência guarda a referência da declaração, conforme o contrato do comando.

## Recibo de passagem de turno — 13/10/2026

`ShiftHandoff` guarda `notes`, `snapshot`, `createdBy` e `receivedBy`: texto escolhido pelo operador e identificadores dos responsáveis e das fontes operacionais. O snapshot usa rótulos genéricos, estados e referências, sem copiar nomes, telefones, endereços, notas de ocorrências ou credenciais de pagamentos. Texto livre continua podendo conter dados pessoais residuais; a validação de padrões reconhecidos não é uma garantia de anonimização.

A política técnica `shift-handoff` permite leitura por até **30 dias**, usa `createdAt` para exclusão pelo motor de retenção e inclui exclusão na anonimização da conta. Retenções legais existentes continuam sendo respeitadas pelo motor. O prazo é uma escolha operacional conservadora, não uma declaração de prazo legal. Todos os endpoints exigem a filial atual e as permissões cumulativas `shift.view`, `shift.manage`, `bill.view`, `cash_register.view`, `bill.payment.register`, `delivery.view`, `kitchen.queue.view`. A trilha guarda autor, ação, quantidade de notas e resumo criptográfico, sem texto das notas; o journal de repetição guarda apenas o ID do recibo.

O recibo é comunicação interna: recebê-lo não quita conta, não conclui pedido, não resolve ocorrência nem envia aviso externo. A fotografia só pode ser recebida durante cinco minutos e enquanto as fontes consultadas permanecem com a mesma versão. Nenhuma finalidade de treinamento de IA foi adicionada.

## Incremento da onda R1 da Loja App v5 — 02/10/2026

O aviso de privacidade da loja passou à versão **2026-10-02** (texto aprovado
pelo dono em `auditoria/loja-app-v5/correcoes-20261002/aviso-privacidade-v2026-10-02.md`).
A versão antiga dizia "não são usados para propaganda" ao lado da caixa de
novidades; a nova descreve a conta, o Clube, o marketing com opt-in, os
operadores e os prazos. O servidor já aceitava o formato `AAAA-MM-DD` nas três
portas que gravam o aceite (pedido, cadastro por senha, código) e no CHECK do
banco — `aviso-de-privacidade-2026-10-02.spec.ts` prova as quatro.

O que mudou no tratamento, e onde está no código:

| Assunto                                                     | Antes                                      | Agora (onda R1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Onde                                                                                                                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conta com senha (`StoreCustomerAccount` com `passwordHash`) | guardada até eliminação solicitada         | **apagada (lápide) depois de 24 meses sem nenhum pedido ligado à conta, login ou sessão usada**; quem tem e-mail **confirmado** recebe um aviso 30 dias antes e a conta só sai 30 dias depois do aviso (60 dias de carência se o aviso não puder sair). Retenção legal pessoal aberta na rede segura a lápide                                                                                                                                                                                                                                                                                                       | `StoreCustomerAccountService.anonymizeInactivePasswordAccounts`, `StoreCustomerInactivityNoticeService`, relógio diário `store-customer.anonymize`; coluna `StoreCustomerAccount.inactivityNoticeSentAt` |
| Excluir a conta pela loja                                   | só pelo encarregado (painel)               | o titular apaga em Conta → Privacidade → **Excluir minha conta**, com a confirmação digitada `EXCLUIR` e, se a conta tem senha, a **senha atual** (R1+R2, revisão de segurança m1). Mesma rotina do encarregado; os pontos do Clube somem; a recusa por retenção legal não revela o motivo jurídico. Com o telefone **não verificado**, a exclusão pela própria pessoa só apaga os pedidos **ligados à conta** (ticket), nunca os de outra pessoa com o mesmo número (B1); os que sobram ficam para o encarregado, contados na trilha                                                                               | `POST /public/v1/s/:storeSlug/me/erase` → `DataSubjectService.eraseOwnStoreCustomerAccount`                                                                                                              |
| Senha esquecida sem e-mail                                  | a única saída era eliminar a conta         | a equipe gera um link de **uma** troca de senha (30 min), só com os **4 últimos dígitos** que a pessoa confirma e o **motivo** (revisão de segurança M2), e nunca para conta com e-mail confirmado (ela se recupera sozinha); conta, pontos, histórico e endereços ficam; todas as sessões caem na troca. O token só existe como SHA-256 (`StoreCustomerAuthToken.staffIssued = true`); a trilha registra quem emitiu, o motivo e até quando (`access_reset_issued`) e a troca concluída com o IP só em hash (`access_reset_completed`), nunca o token; a conta mostra ao cliente "Senha redefinida pela loja em …" | `POST /v1/storefront/accounts/:id/reset-access` (`customer.manage`)                                                                                                                                      |
| Opt-in de novidades                                         | gravado como consentimento de quem digitou | **gravado, mas não utilizável enquanto o telefone não for verificado** (decisão D5): a conta de senha só declarou o número, e um consentimento dado ali seria em nome de outra pessoa. Toda leitura do opt-in carrega `marketingOptInUsable` e `phoneVerified` (perfil `/me`, busca do encarregado, ficha do CRM, `Customer.preferences`)                                                                                                                                                                                                                                                                           | `store-customer-marketing.ts`                                                                                                                                                                            |
| Carteira (cartão salvo)                                     | —                                          | a referência do cliente no Mercado Pago (`StoreCustomerPaymentProfile.providerCustomerId`) é o único vínculo guardado; o cartão fica no Mercado Pago; nenhum PAN/CVV passa pelo nosso servidor                                                                                                                                                                                                                                                                                                                                                                                                                      | ver §1.5 e o congelamento do trilho de pagamento                                                                                                                                                         |
| Cadastro em série                                           | só tetos por IP (30/h) e telefone (5/h)    | mais um teto **por filial** (aviso na central em 30/h, recusa em 120/h, configuráveis), contado depois do captcha                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `CUSTOMER_REGISTRATION_BRANCH_*`                                                                                                                                                                         |

**Liberar este número** (achado X10). Quando alguém ocupou o telefone de outra
pessoa, o encarregado busca a conta pelo telefone exato e a **elimina**
(`DELETE /v1/storefront/accounts/:id`, `customer.manage`): a lápide troca o
telefone por `#` + 15 hex e o número fica livre para o dono de verdade se
cadastrar. É a mesma eliminação LGPD — auditada, bloqueada por retenção legal e
por pedido em andamento. Ver `docs/runbooks/loja-conta-do-cliente.md`.

## Incremento do portal do entregador — 22/09/2026

`CourierDeliveryTrace` guarda `outbound` e `returning`: amostras GPS observadas,
com hora, precisão, segmentos e metros informativos. O entregador deve autorizar
separadamente o aviso `2026-09-22`; o antigo aceite de compartilhar a última
posição não autoriza gravar o trajeto. `CourierRunToken` registra
`trackingEnabled`, `trackingConsentVersion`, `trackingConsentAt` e
`trackingRevokedAt`. Desligar interrompe novas gravações; ligar novamente inicia
outro segmento, sem ligar os pontos do intervalo.

| Modelo                 | Prazo   | Corte e acesso                                                                                                                                                                                            |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CourierDeliveryTrace` | 30 dias | `createdAt` do primeiro ponto; atualização não prorroga. A leitura do portal recusa dados vencidos, a purga `PERSONAL_INTAKE` apaga a linha, e a anonimização do entregador ou da conta também a elimina. |

Cada coordenada fica em uma única perna de entrega; o retorno pertence à última
parada efetivamente entregue, inclusive fora da sequência planejada. Distâncias
de amostras, sujeitas a lacunas e precisão do aparelho, não
substituem preço, distância cobrada nem remuneração. O detalhe de mapa é privado,
limitado ao token válido do próprio entregador, tenant e filial, e aos últimos
30 dias. Histórico não inclui nome, telefone ou endereço textual do cliente.
O titular pode obter as amostras pelo fluxo autenticado de portabilidade operado
pelo restaurante. O portal não registra GPS enquanto está oculto; abrir outro
aplicativo de navegação pode interromper a coleta. Não há promessa de GPS em
segundo plano de um navegador móvel.

A prova em PostgreSQL revelou que os `CHECK`s de `DataRetentionRun` e
`DataRetentionHold` ainda recusavam as classes pessoais já declaradas pela
política. A migração `20260922121000_retention_personal_classes` alinha esses
valores; o teste de integração executa a purga real do GPS com o mesmo escopo
do relógio de retenção. A execução em produção continua condicionada às flags
de retenção e aos bloqueios legais existentes.

> **Versão 2 — 30/08/2026.** Política de retenção executável correspondente:
> `2026-09-29.v15` (`services/api/src/data-retention/retention-policy.ts`:
> a v12 do plano da corrida com a declaração da porta e a v12 da ocorrência
> da entrega, feitas em paralelo, juntas; a v14 acrescenta o resultado da
> Sinapse, `SinapseArrivalOutcome`, que não guarda dado pessoal; a v15
> acrescenta a conta do cliente da loja pública — seção 1.5 abaixo),
> com o incremento de trajetos descrito acima.
>
> A versão 1 (29/08) deixou **catorze** modelos sem prazo nenhum. A versão 2
> fecha os catorze: **seis** com prazo executável, um com cobertura por cascata
> declarada em código, e sete com a decisão escrita de **não** ter relógio. Ver
> **D-6** e **D-7**.
>
> O sexto prazo é o `SignupAttempt`, e ele exigiu que o motor aprendesse a
> purgar **sem tenant** — a parede de mecanismo diagnosticada em **D-8** e
> derrubada em **D-9**, no mesmo dia.
>
> Este documento **não substitui** o [baseline operacional
> LGPD](./lgpd-baseline-operacional.md), de 13/07/2026 — ele o completa. O
> baseline organiza responsabilidade, incidente e fluxo de titular por
> **categoria**; este aqui desce ao **campo**, porque a pergunta que um pedido de
> titular faz é "em qual tabela, em qual coluna", e categoria nenhuma responde.

## Por que este documento existe

O baseline de 13/07 dizia "cliente: nome, telefone, e-mail, nascimento,
preferências". Estava certo e era insuficiente por dois motivos medidos em
29/08/2026:

1. **Ele não sabia de tudo.** A medição encontrou 113 campos pessoais e 71
   colunas de ator espalhados por 6.744 linhas de schema — 62 do cliente final,
   29 do funcionário, 17 do entregador, 5 do fornecedor. Quatro modelos
   acumulavam dado pessoal **para sempre** sem aparecer em nenhuma política:
   `PublicOrderTicket`, `DeliveryOrder`, `Customer` e `DeliveryProofPhoto`.
2. **Ele não reprovava nada.** Um documento em Markdown continua verde quando
   alguém adiciona uma coluna de telefone a uma tabela nova. Por isso este
   inventário tem uma **contrapartida em código**: `PERSONAL_DATA_MODELS`, em
   `services/api/src/data-retention/retention-policy.ts`, e um teste
   (`retention-policy.spec.ts`) que reprova se o código listar um modelo que
   este arquivo não menciona.

Se este documento e o código divergirem, o CI fica vermelho. É a diferença entre
um inventário e uma fotografia antiga.

---

## 1. Cliente final

### `Customer` — o cadastro

| Campo                                 | Base legal                                                                   | Prazo                                                                                                                                              | Quem acessa                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `name`, `phone`, `email`, `birthDate` | Art. 7, V (execução de contrato) e IX (legítimo interesse do relacionamento) | Sem prazo automático — ver decisão **D-1**                                                                                                         | `customer.view` (leitura), `customer.manage` (escrita e eliminação) |
| `searchFolded`, `searchPhone`         | Mesma finalidade de busca de `name`/`email` e `phone`                        | Derivados `GENERATED STORED`: recalculados na correção/anonimização da origem e eliminados com a linha; sem prazo independente nem `UPDATE` direto | Mesmas permissões do cadastro; não são uma cópia histórica          |
| `preferences` (Json livre)            | Art. 7, IX                                                                   | idem                                                                                                                                               | idem                                                                |
| `privacyConsentAt`                    | Art. 8 (registro do consentimento)                                           | acompanha o cadastro                                                                                                                               | idem                                                                |
| `status`                              | — (não identifica)                                                           | —                                                                                                                                                  | idem                                                                |

**Eliminação:** `DELETE /customers/:id`, com confirmação pelo nome exato e
motivo escrito. Apaga a linha, apaga as notas por cascata, **redige** nome e
telefone em `Reservation` e `WaitlistEntry` (que guardam cópia própria) e
devolve um relatório do que sobrou e por quê.

**Acesso e portabilidade:** `GET /customers/:id/personal-data`.

**Correção:** `PATCH /customers/:id` (já existia).

### `CustomerNote` — o que a equipe escreve sobre a pessoa

| Campo                             | Base legal | Prazo                          | Quem acessa                         |
| --------------------------------- | ---------- | ------------------------------ | ----------------------------------- |
| `note` (texto livre), `createdBy` | Art. 7, IX | acompanha o cadastro (cascata) | `customer.view` / `customer.manage` |

Texto livre sobre uma pessoa é mais sensível que a ficha: "reclamou da conta",
"não gosta de cebola". Nunca sai por relógio isolado — sairia a nota sem a ficha
ou a ficha sem a nota.

### `PublicOrderTicket` — o pedido do link público

Desde 17/10/2026, `fiscalRecipientTaxId` guarda o CPF/CNPJ opcional solicitado
para a NFC-e. Ele acompanha o ticket no prazo operacional e e removido no
encerramento da conta, como seus demais dados pessoais. A copia no documento
fiscal autorizado segue a politica propria de `FiscalDocument`; eliminar o
pedido nao altera o XML fiscal. A leitura publica da nota exige o link secreto
do proprio pedido e apresenta o documento mascarado; pedidos de mesa
compartilhada nao usam esse acesso.

| Campo                                                                                                                                                            | Base legal                                               | Prazo                            | Quem acessa                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------- | ----------------------------------------------------- |
| `customerName`, `customerPhone`, `customerNote`                                                                                                                  | Art. 7, V                                                | **180 dias** (DELETE automático) | escrita anônima pelo link; leitura sob `order.create` |
| `addressLabel`, `addressStreet`, `addressNumber`, `addressComplement`, `addressDistrict`, `addressCity`, `addressState`, `addressPostalCode`, `addressReference` | Art. 7, V                                                | 180 dias                         | idem                                                  |
| `latitude`, `longitude`                                                                                                                                          | Art. 7, V                                                | 180 dias                         | idem                                                  |
| `paymentIntentNote` — "vou pagar com nota de 100", texto livre do cliente                                                                                        | Art. 7, V                                                | 180 dias                         | idem                                                  |
| `privacyNoticeVersion`, `privacyConsentAt` — o aceite do aviso (**D-11**)                                                                                        | Art. 9 (informação ao titular)                           | 180 dias                         | idem                                                  |
| `sourceIpHash`                                                                                                                                                   | Art. 7, IX (antifraude); IP **nunca** é gravado em claro | 180 dias                         | idem                                                  |

**Exceção fiscal, escrita em SQL:** ticket com `PaymentCharge` ou `RefundIntent`
vinculado fica fora da purga. Evidência financeira vence minimização.

### `DeliveryOrder` — a entrega

| Campo                                                                                                        | Base legal | Prazo                            | Quem acessa                         |
| ------------------------------------------------------------------------------------------------------------ | ---------- | -------------------------------- | ----------------------------------- |
| `customerName`, `phone`                                                                                      | Art. 7, V  | **730 dias** (DELETE automático) | `delivery.view` / `delivery.manage` |
| `addressLine`, `neighborhood`                                                                                | Art. 7, V  | 730 dias                         | idem                                |
| `latitude`, `longitude`, `arrivedLatitude`, `arrivedLongitude`                                               | Art. 7, V  | 730 dias                         | idem                                |
| `routeGeometry` (Json) — o traçado até a porta                                                               | Art. 7, V  | 730 dias                         | idem                                |
| `returnGeometry` (Json) — o traçado **a partir da** porta (última parada → filial)                           | Art. 7, V  | 730 dias                         | idem                                |
| `legTargetLatitude`, `legTargetLongitude` — a coordenada da casa quando a perna foi medida (Entregas V3 5.2) | Art. 7, V  | 730 dias                         | idem                                |
| `deliveryProofNote` — a prova de entrega em texto livre, que às vezes **nomeia quem recebeu**                | Art. 7, IX | 730 dias                         | idem                                |

A nota e a conta continuam no `Order`/`Bill`, que esta purga **não** toca:
`DeliveryOrder` aponta para `Order`, e não o contrário. Entrega com estorno
vinculado fica pela obrigação fiscal.

### `DeliveryRunPlanRevision` — o plano da corrida (Entregas V3 5.2)

| Campo                                                                                               | Base legal | Prazo                                                        | Quem acessa                           |
| --------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------ | ------------------------------------- |
| `legs` (Json) — o traçado de cada perna até a porta dos clientes                                    | Art. 7, V  | **730 dias** (DELETE automático), o prazo da `DeliveryOrder` | `delivery.view` / `delivery.dispatch` |
| `startPoint` (Json) — de onde o plano parte; no replanejamento pode ser a posição GPS do entregador | Art. 7, V  | 730 dias; prévia não aplicada sai em **7 dias**              | idem                                  |
| `reasonNote` — o motivo do replanejamento em texto livre do operador; pode nomear alguém            | Art. 7, IX | 730 dias                                                     | idem                                  |

A revisão 1 nasce no despacho; cada replanejamento aplicado acrescenta uma.
Nenhuma tabela aponta para a revisão e nenhum dinheiro depende dela: a purga e
a anonimização de conta apagam a linha inteira, e a corrida e as paradas ficam.

### `DeliveryProofPhoto` — a foto da entrega

| Campo                                                      | Base legal                    | Prazo                           | Quem acessa                               |
| ---------------------------------------------------------- | ----------------------------- | ------------------------------- | ----------------------------------------- |
| `bytes` (JPEG dentro do Postgres), `latitude`, `longitude` | Art. 7, IX (prova de entrega) | **90 dias** (DELETE automático) | nenhum caminho hoje — ver decisão **D-3** |

### `Reservation` e `WaitlistEntry` — cópias próprias

| Campo                                    | Base legal | Prazo                                            | Quem acessa          |
| ---------------------------------------- | ---------- | ------------------------------------------------ | -------------------- |
| `Reservation.name`, `.phone`, `.notes`   | Art. 7, V  | **730 dias** (DELETE automático, por `startsAt`) | `reservation.manage` |
| `WaitlistEntry.name`, `.phone`, `.notes` | Art. 7, V  | **90 dias** (DELETE automático, por `createdAt`) | `waitlist.manage`    |

Estas duas colunas **não são projeções** do `Customer`: são preenchidas na
criação da reserva e sobrevivem ao `onDelete: SetNull`. A eliminação por pedido
do titular já as redige, e desde 30/08/2026 existe também prazo para a reserva
de quem nunca teve cadastro — ver decisão **D-6**.

`Reservation` corta por `startsAt`, e não por `createdAt`: é o único carimbo
destas tabelas que mede **atividade** (a noite reservada) em vez de nascimento —
a diferença exata que manteve o `Customer` sem prazo. Ele também protege a
reserva marcada com meses de antecedência, que fica no futuro e nunca é elegível.

### `Order` e `CouponRedemption`

| Campo                                           | Base legal                            | Prazo                                                            | Quem acessa   |
| ----------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------- | ------------- |
| `Order.customerName`, `.customerPhone`          | Art. 7, II (obrigação fiscal)         | **sem prazo por relógio, decidido** — ver **D-7**                | `order.view`  |
| `Order.fulfillmentNote` — recebe o **endereço** | Art. 7, II (obrigação fiscal)         | **sem prazo por relógio, decidido** — ver **D-7** e **D-10**     | `order.view`  |
| `CouponRedemption.customerPhone`                | Art. 7, IX (teto por pessoa do cupom) | **cascata com o ticket público** (180 dias), declarada em código | `report.view` |

Não existe "resgate de balcão sem prazo": `CouponRedemption.ticketId` é **NOT
NULL** e a chave estrangeira para `PublicOrderTicket` é `Cascade`, então todo
resgate morre com o ticket. Um prazo próprio mais curto seria um defeito — o
telefone existe para impor o teto por pessoa do cupom, e apagá-lo antes
devolveria a mesma pessoa ao limite zerado.

### `FiscalNumberVoid` — inutilizacao de numeracao NFC-e (17/10/2026)

O CNPJ do emitente, a autoria (`requestedBy`), o motivo (`reason`) e a mensagem
do desfecho (`statusMessage`) acompanham a prova da inutilizacao. Texto livre
pode identificar pessoas. A politica tecnica e `COMMERCIAL_LEDGER`, 1.825 dias,
`ARCHIVE_ONLY`, com preservacao explicita no encerramento da conta, seguindo a
politica fiscal existente; o prazo continua sujeito a validacao juridica. A
consulta exige `settings.view`; solicitar e reconciliar exigem
`settings.manage`, no mesmo tenant e filial. O XML e privado, com integridade
conferida por SHA-256. O ZIP mensal inclui as faixas e XMLs, sem copiar motivo
nem autoria para o CSV. Nenhum token, senha ou certificado entra na tabela.

### Revisões fiscais e dispatch privado (24/10/2026)

Modelos: `FiscalConfigurationRevision`, `FiscalConfigurationActivation`,
`FiscalCalculationRevision` e `FiscalEmissionDispatch`.

`FiscalConfigurationRevision.content` preserva identificação e parâmetros do
emitente, sem token, A1 ou CSC. `FiscalConfigurationActivation.actorId/reason`
registra a autoria da publicação. `FiscalCalculationRevision.content/actorId`
guarda cálculo normalizado, CPF/nome/endereço exigidos pela nota e autoria;
`FiscalEmissionDispatch.requestBody` guarda os bytes exatos preparados para envio.
Esses campos não aparecem nas listagens nem nos eventos da nota. Seguem a política
fiscal existente de `COMMERCIAL_LEDGER`, 1.825 dias, `ARCHIVE_ONLY`, com `PRESERVE`
no encerramento do tenant e sem exclusão por cascata. O prazo continua sujeito à
validação jurídica já declarada para o documento fiscal; não se institui nova
base legal ou prazo. A migração não reconstrói histórico que nunca foi observado.

### `FiscalDocument` — a nota fiscal de consumidor (NFC-e, passo F2, 16/10/2026)

| Campo                                                                                                              | Base legal                                 | Prazo                                                                                                                                                                                                                                                                                        | Quem acessa                                                                 |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `FiscalDocument.recipientTaxId` — o CPF/CNPJ que o consumidor pediu na nota, só dígitos (CNPJ alfanumérico aceito) | Art. 7, II e art. 16, I (obrigação fiscal) | **1.825 dias, `ARCHIVE_ONLY`** (`COMMERCIAL_LEDGER`, o molde do razão comercial; cinco anos ainda hipótese até a validação jurídica). Não é redigido no encerramento da conta nem a pedido do titular: é parte do documento autorizado pela SEFAZ (`tenant-offboarding-plan.ts`, `PRESERVE`) | `bill.view`, com o número **mascarado** na tela (`fiscal-document.view.ts`) |

A nota é opcional: só existe na filial que ligou a emissão. O XML autorizado,
que também leva o CPF/CNPJ, fica num armazenamento **privado** (sem domínio
público, nunca o bucket de mídia), citado pela chave do objeto e pelo SHA-256.
As tentativas (`FiscalDocumentAttempt`) e o diário (`FiscalDocumentEvent`) não
copiam o documento da pessoa: o diário guarda códigos e valores, com teto de
tamanho no banco.

### Canal de marketplace

| Modelo / campo                                                                                                | Base legal | Prazo                                                              | Quem acessa       |
| ------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------ | ----------------- |
| `ChannelOrderLink.customerDocument` (CPF/CNPJ), `.customerPhoneLocalizer`, `.courierName`, `.courierPhotoUrl` | Art. 7, V  | **sem prazo por relógio, decidido** — ver **D-7**                  | `settings.manage` |
| `ChannelDriverRequest` — `.addressStreet/Number/Complement/District/City/State/PostalCode`, `.customerPhone`  | Art. 7, V  | **730 dias** (DELETE automático), a mesma idade da `DeliveryOrder` | `delivery.manage` |
| `ChannelReview.customerName`                                                                                  | Art. 7, IX | **365 dias** (DELETE automático)                                   | `report.view`     |

A cascata da `DeliveryOrder` cobria apenas o pedido de entregador **com**
vínculo, e `deliveryOrderId` é opcional: a cotação que nunca virou entrega
guardava endereço completo para sempre. O prazo próprio fecha essa órfã, com a
mesma guarda de dinheiro da entrega.

`ChannelReview` é espelho: a avaliação continua pública no parceiro, que é a
fonte da verdade. Os 365 dias empatam com o `ProviderCommandJournal` que prova a
resposta da casa, para que pergunta e resposta expirem juntas. O nome também
ecoa dentro de `payload` (retrato cru), e é por isso que a disposição é `DELETE`
da linha e não redação de coluna — só o `DELETE` alcança o eco no JSON.

### 1.5 A conta do cliente da loja pública (Loja App v5, 29/09/2026)

Atualização de 30/09/2026: o acesso por telefone + senha é independente do
canal SMS, que permanece desligado. O número identifica a conta única dentro
do restaurante (tenant); cadastrar o número não comprova posse do telefone e
não vincula pedidos ou contatos antigos por coincidência de número.

`StoreCustomerAccount.passwordHash` armazena somente Argon2id, nunca a senha.
`recoveryEmail` e `recoveryEmailVerifiedAt` sustentam a recuperação: somente
e-mail confirmado pode receber um token de redefinição. Esses campos e os
metadados de autenticação não são expostos ao restaurante nem entram em logs
ou arquivos de retenção. São neutralizados na anonimização e no encerramento
do tenant, junto da revogação das sessões. O contato CRM novo mantém o telefone
como não verificado; autorização para marketing é opcional, separada e datada.

Atualização de 01/10/2026: o cadastro pede somente telefone e senha. E-mail
de recuperação pode ser acrescentado depois, com prova da senha atual e
confirmação do endereço; a carteira exige essa confirmação quando o processador
precisa do e-mail para cadastrar o cliente. Isso não condiciona o cadastro nem
os pedidos. `privacyNoticePresentedVersion` e `privacyNoticePresentedAt` registram
a apresentação do aviso, sem fabricar um aceite nos campos legados de consentimento.
A conta com senha e seus endereços ficam até eliminação solicitada, encerramento
válido do restaurante ou **24 meses sem nenhum pedido ou acesso** (onda R1, aviso
2026-10-02 — ver o incremento no topo deste documento); o relógio de 180 dias dos
endereços abrange somente contas legadas sem senha. A expiração de pontos continua
seguindo a regra do Clube.

`StoreCustomerAuthToken` é tenant-scoped e guarda `accountId`, tipo da ação,
digest SHA-256 do token, validade e consumo. O token bruto aparece somente no
link enviado ao titular. A retenção automática faz **DELETE após 2 dias por
`createdAt`**; eliminação do titular e encerramento do tenant apagam esses
tokens imediatamente. Consumo único, expiração e vínculo à conta são
conferidos no servidor; redefinir senha revoga as sessões anteriores.

Até aqui o cliente do link era um **visitante**: nome, telefone e endereço
viviam só no ticket do pedido. A Loja App v5 acrescenta a conta por celular
verificado (D8), e com ela quatro tabelas novas — `StoreCustomerAccount`,
`StoreCustomerOtp`, `StoreCustomerAddress` e `StoreOrderReview` —, todas
declaradas em `PERSONAL_DATA_MODELS`, com prazo ou cobertura, e no plano de
encerramento de conta (`tenant-offboarding-plan.ts`). Nenhuma delas existe para
quem nunca fez login: o pedido de visitante continua exatamente como está.

| Modelo / campo                                                                                                                                                                                                                                                                                                                                                                                                                                       | Base legal                                  | Prazo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Quem acessa                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `StoreCustomerAccount.phoneE164`, `.name` — a conta da rede (tenant), identificada pelo celular brasileiro em E.164                                                                                                                                                                                                                                                                                                                                  | Art. 7, V e IX                              | **sem DELETE por relógio, com lápide aos 24 meses** (onda R1, aviso 2026-10-02): conta com senha vira lápide depois de 730 dias sem pedido ligado à conta, login ou sessão usada (aviso por e-mail 30 dias antes só para e-mail confirmado); a conta legada sem senha, aos 730 dias sem `lastLoginAt`. O titular apaga pela loja (Excluir minha conta) e o encarregado pelo painel. A conta nunca é apagada (`PublicOrderTicket`, `Coupon` e `LoyaltyLedgerEntry` usam `RESTRICT`): na anonimização telefone vira lápide `#` + 15 hex, nome e recuperação saem, endereços somem, sessões são revogadas e saldo sai pelo lançamento aplicável. Arquivos genéricos excluem contas com senha ou e-mail de recuperação | a própria pessoa, pela sessão dela (`/public/v1/.../me`); `customer.manage` para a eliminação a pedido e para o link de redefinir acesso  |
| ↳ **executor da anonimização por inatividade** — `store-customer-account.service.ts#anonymizeInactiveAccounts` (job diário `store-customer.anonymize`, Wave 1b / B2). Declarado como `executor` em `retention-policy.ts`; **em 29/09/2026 ainda não escrito** — `retention-policy.spec.ts` (`EXECUTORES_PENDENTES`) fica vermelho se o serviço nascer sem ele                                                                                        | —                                           | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `StoreCustomerOtp.phoneE164`, `.sourceIpHash` — o desafio de login (código só como HMAC; IP só como hash com sal)                                                                                                                                                                                                                                                                                                                                    | Art. 7, IX (segurança)                      | **1 dia** (DELETE automático, `PERSONAL_INTAKE`, por `createdAt`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ninguém lê; a API só compara o HMAC                                                                                                       |
| `StoreCustomerAddress` — `.label`, `.postalCode`, `.street`, `.number`, `.complement`, `.district`, `.city`, `.state`, `.reference`, `.latitude`, `.longitude`, copiados de uma cotação verificada                                                                                                                                                                                                                                                   | Art. 7, V                                   | Conta com senha: até eliminação solicitada ou encerramento válido do restaurante. Somente conta legada sem senha: **180 dias de inatividade da conta e da última edição**, em `PERSONAL_INTAKE`; o predicado consulta `passwordHash` e `lastLoginAt` da conta dona. Some na anonimização e por cascata da conta                                                                                                                                                                                                                                                                                                                                                                                                    | a própria pessoa; nunca o painel                                                                                                          |
| `StoreCustomerPaymentProfile` — vínculo da conta ao cliente no processador (`accountId`, `providerCustomerId`), separado por restaurante, conta recebedora e ambiente; consentimento para salvar cartão                                                                                                                                                                                                                                              | Art. 7, V                                   | `PERSONAL_REGISTRY`, `ARCHIVE_ONLY` no motor genérico. A anonimização bloqueia imediatamente o uso; o executor específico `StoreCustomerWalletService.purgeErasedProfiles` remove o cliente e os cartões no processador e só depois elimina a referência local. O job diário inclui restaurantes encerrados e continua com a carteira desativada. Falha externa conserva o vínculo para tentar novamente, sem declarar a exclusão concluída                                                                                                                                                                                                                                                                        | a própria pessoa autenticada; nenhum PAN, CVV ou documento do cartão é persistido nesta tabela                                            |
| `StoreCustomerBranchContact` — associação explícita entre conta, filial e contato CRM, sem adoção por coincidência de telefone                                                                                                                                                                                                                                                                                                                       | Art. 7, V                                   | Na eliminação individual todos os contatos explicitamente associados são anonimizados; ficam somente os identificadores do vínculo com a conta lápide. O encerramento do restaurante apaga a associação depois de drenar as escritas da conta. Marketing é separado e opcional                                                                                                                                                                                                                                                                                                                                                                                                                                     | a pessoa autenticada e a equipe autorizada da filial; nenhum vínculo de outra filial é inferido por telefone                              |
| `StoreCustomerDeviceSession` — hashes do refresh e CSRF, vínculo à conta, expiração, revogação e envelope cifrado de repetição de rotação                                                                                                                                                                                                                                                                                                            | Segurança da conta                          | Credencial com 365 dias de validade renovada no refresh e bearer de 15 minutos. `TECHNICAL_TRANSIENT`: limpeza 30 dias após vencer; logout, reset de senha, revogação administrativa e eliminação revogam a autoridade. O encerramento do restaurante apaga o device. Envelope de rotação: 30 segundos, com limpeza específica em lotes                                                                                                                                                                                                                                                                                                                                                                            | servidor de autenticação; refresh somente em cookie HttpOnly, bearer curto em memória; nenhum histórico/endereço/cartão fica nesta tabela |
| `StoreCustomerPaymentProfile.providerRecoveryEmailRef` — e-mail cifrado e intenção anteriores ao create externo                                                                                                                                                                                                                                                                                                                                      | Execução da carteira solicitada pela pessoa | Mantido somente enquanto a criação/exclusão externa estiver incerta, inclusive depois do encerramento do restaurante. A purga recupera exclusivamente o perfil/recebedor/ambiente correspondente, sem reenviar create; após confirmação elimina a referência. Perfis com envelope pendente ficam fora do arquivo genérico                                                                                                                                                                                                                                                                                                                                                                                          | executor da carteira; não aparece na API pública, exportação do titular nem em logs                                                       |
| `StoreOrderReview.comment` — o texto livre da avaliação do pedido                                                                                                                                                                                                                                                                                                                                                                                    | Art. 7, IX                                  | **cascata com o ticket** (180 dias, `public-order-ticket`), declarada em código; no ticket que fica pela obrigação fiscal o `comment` é **redigido aos 365 dias** (`commentRedactedAt`) pelo serviço de avaliações, porque o motor apaga linha inteira e não redige coluna                                                                                                                                                                                                                                                                                                                                                                                                                                         | `report.view` (lista só o código do pedido); a nota pública da loja é materializada em `BranchSettings` e não depende desta linha         |
| ↳ **executor da redação** — `store-order-review.service.ts#redactExpiredComments` (job diário `store-order-review.redact`, Wave 1b / B3). A cascata do ticket só alcança o ticket SEM dinheiro (`NO_MONEY_ATTACHED_TICKET`): o comentário de todo pedido pago depende deste executor. Declarado como `executor` em `retention-policy.ts`; **em 29/09/2026 ainda não escrito** — `retention-policy.spec.ts` fica vermelho se o serviço nascer sem ele | —                                           | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

`StoreCustomerSession` (só o SHA-256 do bearer) e `LoyaltyLedgerEntry` (só ids
e pontos) não carregam dado pessoal e não entram no inventário; a sessão é
`TECHNICAL_TRANSIENT` (30 dias depois de vencer) e o razão é
`COMMERCIAL_LEDGER` (ponto é equivalente a dinheiro — ver o restore drill).

---

## 2. Entregador

| Modelo / campo                                                                                                                                                                                                               | Base legal           | Prazo                                                                                                | Quem acessa                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Courier.name`, `.phone`, `.document`, `.plate`                                                                                                                                                                              | Art. 7, V (contrato) | **sem prazo por relógio, decidido** — ver **D-7**                                                    | `delivery.courier.manage`                                                                                                                                                                                          |
| `CourierRunToken.lastLatitude`, `.lastLongitude`, `.tokenHash`                                                                                                                                                               | Art. 7, V            | **30 dias** (DELETE automático)                                                                      | o próprio entregador, pelo portal do link (`GET /public/v1/run/:token`); o painel vê só `linkActive`, `lastSeenAt`, `lastPositionAt` e a posição quando fresca (`delivery.view`) — ver decisões **D-3** e **D-12** |
| `DeliveryRunReceiptRevision.countReason` — o motivo, em texto livre, da diferença na contagem do Recolher; pode nomear o entregador                                                                                          | Art. 7, II e IX      | 1.825 dias, `ARCHIVE_ONLY`, a mesma classe `AUDIT` da nota de `delivery.run.difference`              | `delivery.view` (o entregador vê só que há motivo, não o texto)                                                                                                                                                    |
| `DeliveryDoorDeclaration.courierId`, `.actor` — quem declarou o pagamento na porta (Entregas V3 4.1); sem texto livre                                                                                                        | Art. 7, II e V       | 1.825 dias, `ARCHIVE_ONLY`, classe `AUDIT` (a mesma do recibo que a consome)                         | o próprio entregador, pelo portal (só a declaração da parada dele); `delivery.view`                                                                                                                                |
| `DeliveryIncident.note`, `.instruction` — o texto livre do "Tive um problema" (a nota do entregador, até 140) e da instrução da loja (até 280); pode nomear o cliente, um terceiro ou o próprio entregador (Entregas V3 4.4) | Art. 7, V e IX       | **90 dias depois de encerrada** (DELETE automático, `PERSONAL_INTAKE`); aberta nunca sai por relógio | o próprio entregador, pelo portal (só as ocorrências da parada dele); `delivery.view`                                                                                                                              |
| `DeliveryIncidentEntry.body` — o fio da ocorrência, com o mesmo texto livre e, na correção do destino (Entregas V3 4.6), o endereço e o ponto antigos e novos da parada                                                      | Art. 7, V e IX       | 90 dias, e só com a ocorrência encerrada (sai antes dela: a chave do fio é `RESTRICT`)               | `delivery.view`                                                                                                                                                                                                    |

**A declaração da porta (Entregas V3, 28/09/2026).** O que o entregador disse
sobre o pagamento de cada porta — recebeu, recebeu em parte, não recebeu, não
sabe a forma — fica em `DeliveryDoorDeclaration`, revisão a revisão (a correção
é uma linha nova). Só identificadores, centavos e códigos: nenhum nome,
telefone, endereço ou texto livre (a nota da ocorrência chega com a ocorrência,
no incremento 4.5, com prazo próprio). A entrega com declaração sai da purga
de 730 dias da `DeliveryOrder` pelo mesmo predicado da entrega com estorno: a
chave estrangeira é `RESTRICT`, e a declaração é evidência do acerto.

**A ocorrência da entrega (Entregas V3, 28/09/2026).** O "Tive um problema"
do entregador e a resposta da loja ficam em `DeliveryIncident` e no fio
`DeliveryIncidentEntry`. O texto livre (a nota do relato, a instrução) é
opcional, curto e **nunca** vai para evento de domínio, outbox, alerta ou
recibo de idempotência — esses levam só ids e códigos (D10). O relógio de 90
dias começa quando a ocorrência encerra: a aberta (um conflito de pagamento
ainda sem prova) não sai por prazo. A anonimização de conta redige as duas
colunas e o texto do fio; as linhas ficam, porque explicam a volta da
mercadoria e o conflito de pagamento que o razão e a custódia registraram. A
eliminação individual do titular segue a regra da `DeliveryOrder`: o pedido
mostra quando o prazo apaga, sem redigir antes.

**O recibo da corrida é só de acréscimo (Entregas V3, 27/09/2026).** Cada
recolhimento, acerto e fechamento acrescenta uma revisão; nenhuma é reescrita
(o banco recusa `UPDATE`, `DELETE` e `TRUNCATE`). O motivo escrito na diferença
é o mesmo texto que a trilha de auditoria recebe como `note` em
`delivery.run.difference` e, na correção da contagem (Entregas V3 6.5), em
`delivery.run.receipt_corrected` — lá a chave é redigida na escrita, aqui ele
fica, porque é a explicação da diferença registrada. Por isso a classe e o prazo são
os da trilha, e a tabela está entre as que impedem a exclusão da conta.

O link do entregador vive 30 dias (`COURIER_LINK_TTL_MS`) e é renovado a cada
envio sem trocar o token — `issue` faz `updateMany` **na mesma linha**, e é por
isso que o link já entregue no WhatsApp continua valendo. O prazo de 30 dias
corre por **`updatedAt`**, o carimbo de **atividade**: envio, batida de posição
e cada abertura do portal o empurram. Cortar por `createdAt` (como estava até
17/09/2026) apagaria um link **ainda válido** — o emitido no dia 0 e reenviado
no dia 20 vale até o dia 50 e era purgado no dia 30, dando 404 no meio da rota.
Com `updatedAt`, a linha só fica elegível 30 dias depois do último uso, nunca
antes de o próprio link vencer, e continua apagando a linha parada (o link que
ninguém reenviou) e cobrindo a investigação de um turno contestado. A posição
só é gravada quando o entregador liga o compartilhamento no portal; a última
posição substitui a anterior (não há rastro).

---

## 3. Funcionário e usuário do sistema

| Modelo / campo                                                                         | Base legal             | Prazo                                             | Quem acessa                 |
| -------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------- | --------------------------- |
| `User.name`, `.email`                                                                  | Art. 7, V              | **sem prazo por relógio, decidido** — ver **D-7** | `user.view` / `user.manage` |
| `AccountActionToken.requestedIpRef`, `MfaLoginChallenge.ipRef`                         | Art. 7, IX (segurança) | pseudonimizado na origem; nunca IP em claro       | `audit.view`                |
| `MultiFactorCredential.secretCiphertext`, `MfaEnrollment.secretCiphertext`             | Art. 7, IX             | cifrado com `MFA_ENCRYPTION_KEY`                  | ninguém lê em claro         |
| `AuditLog.userId` + 70 outras colunas de ator                                          | Art. 7, II e IX        | 1.825 dias, `ARCHIVE_ONLY`                        | `audit.view`                |
| `SaasBillingCustomer` — `.displayName` (identifica o **lojista**, não o cliente final) | Art. 7, V              | ledger comercial, obrigação fiscal — ver **D-7**  | `settings.manage`           |

**O `User` não é lacuna, é anonimização (30/08/2026).** Desativação existe,
eliminação não — e apagar o usuário apagaria a autoria da trilha de auditoria
(`AuditLog.userId` aponta para ele). O caminho correto é **anonimizar**, e ela
existe desde 30/08 no nível da conta (`tenant-offboarding-plan.ts` +
`tenants/tenant-lifecycle.service.ts`). Esta tabela tem, sim, a coluna de
atividade que falta ao `Customer` (`lastLoginAt`); o que falta é a **operação**
por usuário desligado, que é funcionalidade nova e não prazo.

**A trilha não guarda o valor do dado.** Desde 26/08/2026
(`audit-personal-data-redaction.ts`), `AuditLog.before`/`after` gravam
`<redigido>` no lugar de nome, telefone, e-mail, documento e endereço. A trilha
guarda **que** o telefone mudou, e não **qual** era. Sem isso, nenhuma
eliminação deste sistema seria real.

---

## 4. Fornecedor

| Modelo / campo                                   | Base legal     | Prazo                                                     | Quem acessa       |
| ------------------------------------------------ | -------------- | --------------------------------------------------------- | ----------------- |
| `Supplier.name`, `.phone`, `.email`, `.document` | Art. 7, V e II | **sem prazo — decisão jurídica registrada** (ver **D-7**) | `supplier.manage` |

---

## 5. Quem ainda não é cliente

| Modelo / campo                                                          | Base legal                        | Prazo                                                                         | Quem acessa              |
| ----------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------- | ------------------------ |
| `SignupAttempt.email`, `.restaurantName`, `.ownerName`, `.requestIpRef` | Art. 7, IX                        | **90 dias** (DELETE automático, escopo de plataforma) — ver **D-8** e **D-9** | plataforma (super-admin) |
| `ProvisionAttempt.ownerEmail`, `.tenantName`                            | Art. 7, IX                        | **sem prazo por relógio, decidido** — ver **D-7**                             | plataforma (super-admin) |
| `EmailSuppression.email`                                                | Art. 7, II (respeitar a oposição) | **permanente por desenho**                                                    | plataforma               |
| `EmailDeliveryAttempt.recipient`                                        | Art. 7, IX                        | **365 dias** (DELETE automático, só desfecho terminal)                        | plataforma               |

`SignupAttempt` continua sendo o dado com a menor justificativa de guarda do
sistema inteiro — gente que tentou se cadastrar e nunca virou cliente. O que
mudou em 30/08 é que a parede foi **medida**: ela não é de decisão, é de
mecanismo. Ver **D-8**.

`EmailSuppression` é a exceção legítima: a lista de quem pediu para **não**
receber e-mail só cumpre sua função enquanto existir. Apagá-la é voltar a
enviar.

---

## 6. O que sai do sistema (subprocessadores no caminho do dado pessoal)

| Destino                           | O que sai                                                                                                                                                                                       | Estado em 29/08/2026                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Mapbox                            | endereço para geocodificação e rota                                                                                                                                                             | ativo, com conta e contrato                                |
| Cloudflare (Turnstile)            | sinais do navegador e IP de quem resolve o desafio anti-robô do checkout, do login e do cadastro                                                                                                | ativo (onda R1: citado no aviso de privacidade 2026-10-02) |
| Resend                            | endereço de e-mail confirmado da conta: confirmação, recuperação de senha e aviso de conta parada                                                                                               | ativo (citado no aviso 2026-10-02)                         |
| Nominatim / OpenStreetMap público | endereço completo na query string                                                                                                                                                               | **cortado em 29/08** — ver decisão **D-4**                 |
| Mercado Pago                      | valor, referência do pedido e dados de cobrança; com cartão salvo, o cliente e os cartões ficam no Mercado Pago (aqui só `providerCustomerId`) e o e-mail confirmado vai no cadastro do cliente | ativo (carteira por filial, decisão D1)                    |
| iFood                             | pedido, endereço e documento do cliente do marketplace                                                                                                                                          | homologação pendente                                       |

---

## Decisões datadas

### D-1 — `Customer` fica `ARCHIVE_ONLY`, e a eliminação vira rota (29/08/2026)

Seria fácil declarar `DELETE` e dizer que o problema acabou. Seria errado, e o
motivo é o carimbo: a política corta por **uma** coluna de tempo, e a única que
o `Customer` oferece é `createdAt` — a data em que o cadastro nasceu. Um cliente
fiel desde 2019 que jantou ontem tem `createdAt` de seis anos atrás, e o relógio
o apagaria primeiro. `updatedAt` não salva: ele se move quando alguém edita a
ficha, não quando a pessoa volta.

Nenhum carimbo desta tabela mede **atividade**, que é a única coisa que
justificaria um TTL de cadastro. Então a eliminação de cadastro é por **pedido
do titular**, com as exceções auditadas, e a declaração na política serve para o
`dryRun` contar as linhas e o cadastro aparecer no inventário — o que estava
errado antes não era a disposição, era a ausência.

### D-2 — Prazos de dado pessoal de cliente final (29/08/2026)

| Recurso              | Prazo    | Justificativa                                                                                                                                                                                                     |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PublicOrderTicket`  | 180 dias | Cobre contestação de entrega e reincidência de fraude. Depois disso a finalidade acabou, e o que resta é nome, telefone e endereço de quem talvez nunca tenha comprado.                                           |
| `DeliveryOrder`      | 730 dias | Dois anos é o horizonte em que o restaurante ainda compara desempenho de entrega ano a ano. A nota e a conta ficam no `Order`/`Bill`.                                                                             |
| `DeliveryProofPhoto` | 90 dias  | A contestação "não recebi" morre em semanas. Um vazamento desta tabela é um álbum de endereços residenciais.                                                                                                      |
| `CourierRunToken`    | 30 dias  | O link vive 30 dias e é renovado **na mesma linha** a cada envio; o prazo corre por `updatedAt` (atividade: envio, posição, abertura do portal), então apaga o link parado sem nunca apagar um link ainda válido. |

A exceção fiscal não é uma nota de rodapé: está escrita como predicado SQL
(`NO_MONEY_ATTACHED_TICKET`, `NO_MONEY_ATTACHED_DELIVERY`). Registro com
cobrança ou estorno vinculado nunca entra na purga.

### D-3 — As duas tabelas mortas **ficam**, com prazo armado (29/08/2026)

`CourierRunToken` (última posição do entregador) e `DeliveryProofPhoto` (foto da
entrega com coordenadas) não tinham **nenhum** accessor Prisma em todo o
repositório — medido em 29/08/2026. Os helpers `delivery/courier-run.ts` eram
usados apenas pelo próprio spec. Eram tabelas desenhadas e nunca ligadas.

**Opções e a escolha.** Derrubá-las por migration seria irreversível e apagaria
duas funcionalidades projetadas (link do entregador com posição ao vivo, prova
de entrega), forçando quem as implementar a reconstruir o modelo. O risco de
privacidade de uma tabela **vazia** é zero; o risco real é o dia em que alguém
liga a funcionalidade e o dado começa a entrar sem prazo nenhum.

**Decisão:** declarar a retenção agora. A armadilha é desarmada em avanço, sem
custo e sem perda de desenho. Nenhuma migration foi criada nesta onda.

**Atualização (18/09/2026):** o dia previsto chegou para `CourierRunToken` —
ver **D-12**. O prazo já estava lá. `DeliveryProofPhoto` continua sem escritor.

### D-12 — O portal do entregador por link passa a existir (18/09/2026)

`CourierRunToken` ganhou escritor: `CourierLinkService` emite um link **único e
pessoal** por entregador (`<origem pública>/pedir/e/<token>`, capacidade
`COURIER_LINK`, nasce desligada) e o portal anônimo `GET /public/v1/run/:token`
o consome. Só o SHA-256 do token vai para o banco; o token é derivado por HMAC
do id da linha com `PUBLIC_STORE_TOKEN_SECRET`, para o mesmo link poder ser
reenviado. O link vive 30 dias, é renovado a cada envio e pode ser revogado
(`delivery.courier.manage`).

**O que o portal mostra, e a quem.** Só ao portador do token, que é o próprio
entregador, e só sobre a corrida **dele**:

| Dado                                                                                                                                                                                                                                                                                               | Titular    | Onde aparece                                                                       | Por quê                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Courier.name`, `.status`                                                                                                                                                                                                                                                                          | entregador | cabeçalho                                                                          | é a página dele                                                                                         |
| `DeliveryOrder.customerName`, `.addressLine`, `.neighborhood`, `.phone`                                                                                                                                                                                                                            | cliente    | **só paradas ativas** (`run.stops[]`)                                              | o mínimo para entregar e ligar da porta                                                                 |
| `DeliveryOrder.items` (nome e quantidade, **sem preço**)                                                                                                                                                                                                                                           | cliente    | paradas ativas                                                                     | conferir a sacola                                                                                       |
| `run.stops[].payment` — forma de pagamento (`PREPAID`, `CASH_ON_DELIVERY`, `CARD_ON_DELIVERY`, `PIX_ON_DELIVERY`, `VOUCHER_ON_DELIVERY`, `COURTESY`, `UNKNOWN`), troco prometido (`PublicOrderTicket.cashChangeCents`) e o que falta receber (`Bill.totalCents - paidCents`, ou o total do pedido) | cliente    | paradas ativas                                                                     | decisão do dono (18/09/2026): quem está na porta precisa saber como e quanto receber; pago = `null`     |
| `CourierRunToken.lastLatitude`, `.lastLongitude`, `.lastPositionAt`                                                                                                                                                                                                                                | entregador | gravado pelo portal, lido pelo painel (`delivery.view`) só enquanto fresco (3 min) | opt-in no portal; última posição, não rastro                                                            |
| `DeliveryOrder.courierReportedDeliveredAt`, `.courierReportedReturnAt`, `.returnDueAt`                                                                                                                                                                                                             | entregador | portal, Central e relatório do titular                                             | carimbos do trabalho dele; nunca a baixa (`deliveredAt`/`settledAt`/`returnedAt` continuam do operador) |

**O que o portal NÃO mostra.** Entregas encerradas (`history[]`, `today`,
`period`) saem **sem nome, telefone, endereço ou forma de pagamento**: só
código, bairro, horários, km e o que o entregador recebe. Nenhuma entrega de
outro entregador; nenhum cardápio, caixa ou documento. Token inexistente,
vencido e revogado recebem o mesmo 404.

**Um relato do portal SAI DA CASA — "Cheguei" fala com o canal.** `arrivedAt`,
gravado por `POST /public/v1/run/:token/stops/:deliveryId/arrived`, é a entrada
de `REPORT_ARRIVED_AT_DESTINATION` no `ChannelLogisticsReporterService`. Num
pedido vindo de canal (iFood), tocar **"Cheguei" neste link anônimo faz o
restaurante avisar o canal externo que o entregador chegou ao cliente** — e o
canal repassa isso ao aplicativo de quem pediu. Até 18/09/2026 `arrivedAt` só
nascia dentro da baixa feita por um humano autenticado; a transferência é a
mesma de antes (operador → canal, na relação comercial já existente) e a
finalidade é a execução do pedido, mas quem **dispara** passou a ser o portador
de um link que circula em WhatsApp. Não há dado novo saindo: o canal já conhece
o pedido, o cliente e o entregador daquela corrida. Nenhum outro relato do
portal ("Entreguei", "Voltei", posição) sai da casa.

**Retenção e direitos.** Os carimbos novos em `DeliveryOrder` seguem o prazo
da entrega (730 dias) e não são dado pessoal de cliente; entram no relatório
de acesso do entregador (`GET /couriers/:id/personal-data`) ao lado de
`sentAt`/`sentVia`/`sentCount`. A anonimização de conta continua apagando a
linha inteira de `CourierRunToken`. O caminho de acesso/eliminação do
entregador **continua operado pelo restaurante**: o token do portal é
credencial de relato da rota, circula em WhatsApp, e não serve para exercer
direitos do titular.

### D-4 — O endereço do cliente deixa de sair para o OpenStreetMap público (29/08/2026)

`geocoding-provider.ts` caía em `https://nominatim.openstreetmap.org` quando
`NOMINATIM_URL` não estava configurada — e a medição de 29/08/2026 confirmou que
ela **não está configurada em produção**. Toda vez que o Mapbox não respondia ou
não achava (justamente o endereço difícil, o do cliente novo), rua, número,
bairro e cidade daquela pessoa saíam na **query string** para um servidor
público de terceiro: sem contrato, sem operador definido, sem acordo de
tratamento, e registrados no log de acesso de quem hospeda.

Não havia sintoma. A cotação respondia certo — melhor, até, do que responder
"não achei". Um vazamento que **melhora** a experiência é o mais difícil de
encontrar depois.

**Decisão:** fail-closed. Sem instância própria declarada, a reserva não sai; a
cotação degrada para "sem coordenada", que é um resultado pior e é o resultado
certo. Um aviso por processo diz o que está desligado e como religar.

**Alternativa para o dono:** subir um Nominatim próprio (contêiner com o extrato
do Brasil, ~20 GB) e declarar `NOMINATIM_URL`. A reserva volta, com o endereço
nunca saindo da infraestrutura do restaurante. Apontar `NOMINATIM_URL` para um
terceiro continua possível — mas passa a ser um ato escrito, e não um padrão.

### D-5 — O relógio da retenção exige decisão, e ligá-lo é ato do dono (29/08/2026)

`RETENTION_SWEEP_ENABLED` e `RETENTION_PURGE_ENABLED` existiam e eram lidas, mas
não estavam declaradas em lugar nenhum: nem no `env.schema`, nem no preflight de
produção, nem em documento de deploy. O motor de retenção inteiro — política
versionada, arquivo cifrado, legal hold, o relógio diário de 26/08 — nunca rodou
uma vez em produção, e **nada ficava vermelho por causa disso**.

**Decisão:** declarar as duas no schema (default `'false'`, exatamente o
comportamento atual) e fazer o preflight de produção **exigir uma decisão
escrita**. Declarar `false` passa em silêncio, porque é uma decisão. Omitir
reprova, com o nome da variável na tela de quem sobe o deploy.

O preflight também recusa `RETENTION_SWEEP_ENABLED=true` sem
`RETENTION_PURGE_ENABLED=true`: `RetentionMonitor.habilitado()` exige as duas, e
ligar só o agendador produz a **mesma** linha de log de quem não ligou nada.

**Ligar a purga em produção continua sendo ato do dono.** Um preflight que
ligasse sozinho estaria fazendo tratamento sem decisão de quem responde por ele.

### D-5.1 — A primeira varredura é no boot, e um restart não adia a purga (02/09/2026)

A auditoria de 02/09 (achado **LGPD-01**) mediu uma segunda razão para a
retenção "que não roda", além das flags: `RetentionMonitor.onModuleInit` só
agendava a **primeira** varredura para depois de um intervalo inteiro (24 h).
Um processo que reinicia antes disso — deploy diário, OOM, rollout da Railway —
zera o contador. Com um deploy por dia, a purga **nunca** aconteceria, mesmo com
as duas flags ligadas.

**Decisão:** com as duas flags ligadas, a primeira varredura acontece **no
boot**, após um atraso base curto (`RETENTION_SWEEP_BOOT_DELAY_MS`, padrão 30 s)
somado a um jitter uniforme (`RETENTION_SWEEP_BOOT_JITTER_MS`, padrão até 60 s);
as seguintes obedecem `RETENTION_SWEEP_INTERVAL_MS`. O atraso deixa o boot
terminar (pool, migrações, readiness) antes de uma transação `Serializable`
entrar na fila; o jitter espalha réplicas que sobem juntas. Não há trava de
líder global de propósito: cada `purge()` já toma `pg_try_advisory_xact_lock`
**por tenant** dentro da própria transação, que é a granularidade certa — dois
processos em tenants diferentes é paralelismo útil, no mesmo tenant um deles
recua.

**O que não mudou:** `RETENTION_SWEEP_ENABLED` e `RETENTION_PURGE_ENABLED`
continuam nascendo `false`. A varredura de boot obedece às mesmas duas chaves em
série — ligar continua sendo ato do dono, com aprovação jurídica registrada.
Prova: `retention.monitor.spec.ts` ("a primeira varredura acontece no boot"),
cujo primeiro caso reproduz o restart antes do intervalo e falha no código
anterior.

### D-6 — Os cinco prazos que faltavam (30/08/2026)

A versão de 29/08 deixou **quinze** modelos com `retentionKey: null`. Um era
decisão de verdade (`EmailSuppression`, permanente por desenho); os outros
**catorze** diziam, os catorze, "LACUNA CONHECIDA" — a forma educada de dizer
que ninguém decidiu. Seis ganharam prazo que **roda** (o sexto,
`SignupAttempt`, está em **D-9** porque exigiu mudar o motor):

| Recurso                | Prazo    | Coluna de corte | Justificativa medida                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | -------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Reservation`          | 730 dias | `startsAt`      | O produto só lê as **dez** últimas reservas de um cliente (`customers.service.ts`, `take: 10`) e o relatório lê a janela escolhida na tela. O único uso que exige histórico longo é a comparação de temporada, e ela precisa do ciclo anterior ainda existindo: com 365 dias, agosto do ano passado some no dia exato em que alguém o compara. Mesmo número e mesmo argumento do `DeliveryOrder`. |
| `WaitlistEntry`        | 90 dias  | `createdAt`     | Não tem data futura para comparar: a fila nasce e morre no turno. A tela filtra pelo **dia**, o alerta olha quem espera **agora**. Um trimestre cobre a leitura de tempo médio de espera.                                                                                                                                                                                                         |
| `ChannelDriverRequest` | 730 dias | `createdAt`     | Fecha a órfã que a cascata não alcançava. Igual à entrega para não criar duas idades do mesmo endereço.                                                                                                                                                                                                                                                                                           |
| `ChannelReview`        | 365 dias | `createdAt`     | Empata com o `ProviderCommandJournal` que prova a resposta da casa.                                                                                                                                                                                                                                                                                                                               |
| `EmailDeliveryAttempt` | 365 dias | `createdAt`     | Só desfecho terminal; `PENDING` (envio em voo) nunca é elegível.                                                                                                                                                                                                                                                                                                                                  |

**A regra que apareceu ao decidir**, e que vale para a próxima onda: um modelo
só aceita relógio quando existe coluna que mede **atividade**, e não nascimento.
Foi ela que manteve o `Customer` fora em 29/08 e é ela que mantém `Courier` e
`Supplier` fora agora — os três são **cadastro**. Foi ela, também, que autorizou
a `Reservation`.

**Mudança de comportamento declarada:** o prazo do `EmailDeliveryAttempt` move a
trava de duplicata de **eterna** para um ano. A linha _é_ a cerca de
idempotência (`claimAttempt` devolve `DEDUPLICATED` ao achar a chave em `SENT`).
Hoje isso também recusa para sempre um reenvio legítimo de fatura antiga.

### D-7 — Oito modelos ficam **sem** relógio, e isso é uma decisão (30/08/2026)

"Fica sem prazo, e eis por quê" é resposta legítima. O inaceitável é continuar em
branco por omissão — e a diferença entre as duas agora reprova no CI.

| Modelo                | Por quê                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Order`               | Obrigação fiscal vence minimização (regra do repositório, não opinião). `OrderItem`, `KitchenTicket` e `Bill` apontam com `Cascade`: apagar o pedido apagaria itens, comanda e conta. `ChannelOrderLink` e `DeliveryOrder` apontam com `SetNull`: apagar deixaria em silêncio um vínculo de canal e uma entrega órfãos, com o repasse congelado sem o pedido que o explica. As duas colunas já têm as duas saídas que existem: pedido do titular e `REDACT` da anonimização de conta. |
| `ChannelOrderLink`    | Carrega o financeiro **congelado** do pedido de canal (`grossCents`, `commissionCents`, `netCents`, `prepaid`) — a base local da conciliação do repasse. O motor só apaga linha inteira; apagar levaria a conciliação junto com o CPF. O `customerPhoneLocalizer` já expira sozinho (~3 h após a entrega).                                                                                                                                                                            |
| `CouponRedemption`    | Não tem prazo **próprio** e nem por isso vive para sempre: morre por cascata com o ticket, aos 180 dias. A cobertura agora é declarada em código e conferida no boot.                                                                                                                                                                                                                                                                                                                 |
| `Courier`             | Mesma razão do `Customer`: nenhuma coluna mede atividade (`isActive` e `status` são bandeiras). `DeliveryOrder` e `CourierRunToken` apontam para a linha. O vínculo empregatício tem prazo trabalhista próprio — **decisão do jurídico**, já registrada no plano de anonimização.                                                                                                                                                                                                     |
| `User`                | A resposta certa é **anonimizar**, não apagar. Declarar o recurso só para aparecer no `dryRun` teria custo medido: `archiveResource` usa `row_to_json(t)`, então `passwordHash` entraria no arquivo cifrado. Credencial não vira arquivo em troca de contagem de linhas.                                                                                                                                                                                                              |
| `Supplier`            | **Decisão do jurídico**, já registrada: é a contraparte de compra, e o documento aparece na nota fiscal de entrada. Redigir danificaria prova fiscal de terceiro.                                                                                                                                                                                                                                                                                                                     |
| `ProvisionAttempt`    | É a certidão de nascimento da conta. Enquanto a conta existe, o journal é evidência de autorização; o e-mail sai no `REDACT` do encerramento, que é o momento certo.                                                                                                                                                                                                                                                                                                                  |
| `SaasBillingCustomer` | Ledger comercial da contraparte do contrato. Some com a fatura, não antes. Mesmo custo de arquivo do `User`: `credentialRef` é o ciphertext do cartão em arquivo.                                                                                                                                                                                                                                                                                                                     |

### D-8 — `SignupAttempt`: a parede era de mecanismo, e ela caiu (30/08/2026)

**A parede, medida de manhã.** A tabela **não tem coluna `tenantId`**, e toda
consulta do motor (`resourceStats`, `archiveResource`, `deleteResourceBatch`)
escrevia `t."tenantId" = $1` literalmente. Declarar um recurso ali não criaria um
prazo curto: faria a varredura diária falhar para **todos** os tenants, **todos**
os dias, com um erro de coluna inexistente — dentro de uma transação
`Serializable`, somando `failures` em silêncio.

**A parede, derrubada à tarde.** O motor ganhou escopo de plataforma, e
`SignupAttempt` tem prazo: **90 dias** sobre `createdAt`, `DELETE`, na classe
`PERSONAL_PROSPECT` — ver **D-9**.

### D-9 — O motor de retenção passa a ter escopo de plataforma (30/08/2026)

**O que "sem tenant" virou no código:** `tenantId: null`. Não há tenant
sentinela e não há string mágica no motor — a ausência de conta é representada
pela ausência de conta. Na linha de comando digita-se `--tenant @platform`, que
não é um uuid e por isso nunca é confundido com uma conta real; a palavra morre
na fronteira e vira `null`.

**O risco óbvio, fechado por regra e não por atenção.** "Esqueci o tenant e virou
purga de plataforma" está bloqueado por `assertScopeMatchesClass`: o escopo do
chamador e o da **classe** têm de concordar. Classe de tenant com `tenantId:
null` é recusada; classe global com tenant, também. Como a classe é sempre
explícita, o esquecimento vira erro em vez de virar apagamento.

**Uma classe, um escopo.** `PERSONAL_PROSPECT` nasce com um único recurso, e a
regra é obrigatória: `purge()` roda uma vez **por conta**. Um recurso global numa
classe de tenant seria apagado na primeira conta da ordem alfabética e devolveria
zero nas demais — com o `RetentionRun` daquela conta creditando linhas que nunca
foram dela. `validateRetentionPolicy` recusa a mistura no boot.

**A varredura passou a ter dois laços:** classes de tenant, uma vez por conta;
classes globais, uma vez. A global roda por último e sua falha não derruba a das
contas (nem o contrário).

#### Por que **não** tornamos `DataRetentionRun.tenantId` anulável

Este era o caminho aparente, e ele custa três regras do contrato de isolamento —
não apenas o `schemaFingerprint`. Medido em `tenant-isolation.contract.json` (v12)
e no gate `scripts/check-tenant-isolation.mjs`:

1. `DataRetentionRun` é classificado **`branchOptional`**, e o gate exige, para
   essa classe, `requireField(name, "tenantId", false)` — ou seja, `tenantId`
   **não opcional**. Anulá-lo reprova.
2. `DataRetentionRun_tenantId_branchId_fkey` está em **`criticalRelations`**.
3. E também em **`requiredValidatedConstraints`**, cuja checagem varre o
   histórico de migrações exigindo que a constraint tenha sido adicionada **e
   validada**.

O gate que cobra isso vive em `services/api/src/database/**`. Então a execução
sem tenant ganhou a própria tabela, **`PlatformRetentionRun`**, que nasce sem
`tenantId` e sem `branchId` — a forma que o contrato já reconhece como `global`,
a mesma de `SignupAttempt` e `EmailSuppression`. Aditivo: nenhuma FK existente
mudou. Contrato em **v13**, com o modelo novo classificado.

#### "Nunca virou cliente" precisa ser exato

Uma tentativa apagada por engano leva embora a **origem de um cliente real**. A
condição **não** se apoia em `status`/`provisionedAt`, e quem diz isso é o
próprio serviço de cadastro (`self-signup.service.ts`, comentário acima da
escrita do desfecho): _"o que garante UM tenant é o `ProvisionAttempt`, não esta
linha"_. Aquelas colunas são gravadas **depois** do provisionamento, num update
separado que pode falhar ou perder corrida.

A guarda é uma **conjunção** de três sinais, e basta um dizer "virou conta" para
a linha ficar:

1. não existe `ProvisionAttempt` com o mesmo `onboardingRunId` (a autoridade,
   ligada por colunas `@unique` dos dois lados);
2. `status` não é `PROVISIONED`;
3. `provisionedAt` é nulo.

`ProvisionAttempt` com `rolledBackAt` preenchido **também** segura a linha: a
conta existiu e foi desfeita, e a tentativa é a origem daquela história.

#### Duas limitações declaradas, e não escondidas

- **Arquivo cifrado não existe em escopo de plataforma.** O arquivo é uma
  entrega — chave, diretório, manifesto e um humano que responde por ele — e o
  manifesto é carimbado com o tenant a quem pertence. Classe global não tem a
  quem entregar. Hoje é teórico (`PERSONAL_PROSPECT` é inteira `DELETE`); o dia
  em que alguém declarar um recurso global `ARCHIVE_ONLY`, encontra uma recusa
  que diz o que falta construir.
- **Bloqueio legal de plataforma não existe** (`DataRetentionHold.tenantId` é
  obrigatório com FK). A escolha foi **falha fechada**: qualquer bloqueio ativo
  que cubra a classe congela também a varredura global. As duas leituras eram
  defensáveis, mas o custo dos erros não é o mesmo — atrasar uma faxina é
  visível e reversível; apagar durante uma ordem de preservação não volta.

#### E `EmailSuppression` continua sem prazo, de propósito

Ela é irmã do `SignupAttempt` (também `global`, também sem `tenantId`). Desde
30/08 o motor **sabe** purgar em escopo global, então a ausência de prazo aqui
deixou de ser impossibilidade e passou a ser a decisão que sempre foi. **Não a
"conserte":** dar prazo a esta tabela é voltar a enviar e-mail para quem se opôs,
e o dado guardado (um endereço) é menor que o dano de perdê-lo.

---

### D-10 — `Order.fulfillmentNote` entra no inventário, e a eliminação do titular passa a existir (02/09/2026)

A auditoria de 02/09 mediu dois defeitos que se sustentavam um ao outro
(**LGPD-03** e **LGPD-04**).

O primeiro é uma **afirmação falsa no próprio código**: a nota de `Order` em
`retention-policy.ts` dizia, desde 30/08, que "as duas colunas pessoais já têm
as DUAS saídas que existem — a eliminação por pedido do titular e o REDACT da
anonimização de conta". A eliminação por pedido **não existia**: a transação de
`DataSubjectService.erase` tinha quatro escritas (nota, reserva, fila, cadastro)
e nenhuma tocava `order`. Uma eliminação respondia 200 e deixava nome e telefone
no banco.

O segundo é uma **coluna que nenhum mecanismo conhecia**. `Order.fulfillmentNote`
recebe o `addressLabel` do ticket no aceite do link público
(`public-order-inbox.service.ts`) e a rua, o complemento e o ponto de referência
no canal de marketplace (`buildChannelFulfillmentNote`). Ela não estava no
inventário, não estava no plano de anonimização, não saía no documento de acesso
e não era tocada por eliminação nenhuma.

**Decisão.** As três colunas — `customerName`, `customerPhone` e
`fulfillmentNote` — continuam **sem relógio** (D-7 não muda: a obrigação fiscal
vence a minimização e apagar `Order` arrastaria itens, comanda e conta), e
passam a ter as duas saídas que a nota já prometia:

1. a **eliminação por pedido do titular** redige as três, ligadas pelo telefone
   (`Order` não tem `customerId` — não existe outra ponte). Redigir e não apagar,
   porque a linha é a base da nota fiscal e do fechamento de caixa;
2. o **REDACT da anonimização de conta** limpa as três (`REDACT_ORDER`).

**Pedido em andamento recusa a eliminação**, com a mesma disciplina da sessão
aberta: `fulfillmentNote` é o endereço da entrega, e apagá-la no meio do preparo
manda o entregador para a rua sem saber onde é a porta.

**O escopo por telefone é assumido e escrito.** Sob um número reaproveitado, a
eliminação pode redigir o pedido de outra pessoa. Entre redigir demais (apaga um
nome de um histórico operacional) e redigir de menos (deixa nome, telefone e
endereço de quem pediu eliminação), a escolha é a que nunca expõe a mais.

**A catraca que faltava**, e ela tem **duas metades**, porque o defeito tem duas
formas. `retention-policy.spec.ts` ganhou uma varredura do `schema.prisma`:

1. **a coluna esquecida dentro da tabela conhecida.** Toda coluna de texto ou
   coordenada, dentro de um modelo já classificado como portador de dado
   pessoal, cujo nome carregue um radical de dado pessoal, precisa estar
   declarada — ou ter exceção **escrita** no teste, com o motivo. Foi ela que
   encontrou, no mesmo dia, `PublicOrderTicket.paymentIntentNote` e
   `DeliveryOrder.deliveryProofNote`, agora declarados e redigidos;
2. **a tabela que ninguém classificou** (03/09/2026). A metade acima começa o
   laço em `PERSONAL_DATA_MODELS` e por isso é cega para o caso mais comum de
   amanhã: um `model` **novo** com uma coluna de gente. A segunda metade varre
   o schema inteiro e exige que qualquer modelo com coluna de dado pessoal
   esteja declarado — e declarar não é de graça: `assertPersonalDataInventory`
   cobra `retentionKey` válido, `coveredByResourceKey` que aponte para uma purga
   que **realmente apaga**, ou uma nota escrita dizendo por que não há relógio.
   Ou seja: a coluna nova só entra acompanhada da resposta "por quanto tempo ela
   fica". O radical aqui é mais estreito de propósito (sem `name` e sem `note`,
   que devolveriam `Product.name` e `Printer.name` às dezenas), com uma segunda
   rede para o nome que começa pelo ator — `customerName`, `recipientNotes` —,
   onde o ambíguo deixa de ser ambíguo.

As exceções das duas metades são **escritas com o motivo**, e as quatro de hoje
são a mesma decisão: `Branch` é o **controlador**, e o endereço, as coordenadas e
o telefone dali são os do restaurante, publicados de propósito no perfil público
da loja.

**O escopo por filial passa a ser dito.** Acesso e eliminação leem uma filial só
(`Customer` é por filial). Os dois relatórios agora carregam a **contagem** de
cadastros e registros da mesma pessoa em outras unidades do mesmo tenant, com a
instrução de repetir o pedido lá. Contagem, e nunca conteúdo: o operador precisa
saber que há mais; ele não precisa ver o que a outra filial guarda, e "em qual
filial" já é um dado a mais sobre a rotina de alguém.

### D-11 — O aceite do aviso de privacidade passa a existir no link público (02/09/2026)

`Customer.privacyConsentAt` existia desde o esquema original, **saía** no
documento de acesso do titular e tinha exatamente dois escritores no repositório
inteiro: duas linhas do `seed.ts`. Nenhum serviço de aplicação o preenchia. O
`PublicOrderTicket` — que é onde a pessoa de fato entrega nome, telefone e
endereço para um restaurante que ela nunca viu — não tinha coluna alguma de
consentimento (**LGPD-05**).

**Decisão.** O checkout do link público mostra um aviso versionado que identifica
o controlador, e o aceite é um ato afirmativo registrado no ticket:
`privacyNoticeVersion` (do corpo, validado contra `AAAA-MM-DD`) e
`privacyConsentAt` (do relógio do **servidor** — um carimbo de aceite escolhido
pelo próprio interessado não prova nada). Sem aviso aceito, as duas colunas ficam
**nulas**: não há default, porque um default fabricaria consentimento.

**A base legal do tratamento continua sendo a execução do pedido (art. 7, V).**
O que a tela colhe é o **aceite do aviso**, e não autorização para tratar — pedir
uma autorização que a pessoa não pode negar sem perder o serviço é exatamente o
consentimento que a lei não reconhece (art. 8, §§ 3º e 4º). O consentimento livre
e reversível continua sendo o outro: "lembrar meus dados neste aparelho".

**O controlador é identificado pelo perfil público da filial** (nome, endereço e
telefone que a própria API já publica). **Não há campo de razão social nem de
CNPJ** em `Tenant`, `Branch` ou `BranchSettings` — conferido em 02/09/2026.
Enquanto não houver, o aviso identifica pelo nome de fantasia e pelo endereço,
que é a identificação possível e verdadeira. **Preencher razão social, CNPJ e o
canal do encarregado é ato do dono** (ver Lacunas abertas).

**Prazo do dado pessoal no aparelho do cliente.** A loja pública passou a
carimbar a identidade guardada no `localStorage` (nome, telefone e endereço) com
30 dias renováveis na escrita, e a expirar o **snapshot do pedido** — o corpo
canônico em JSON claro — aos 30 dias contados do nascimento, inclusive quando o
desfecho nunca chegou. Antes, os dois ficavam para sempre.

### D-13 — A conciliação D+1 do Mercado Pago nasce **sem** dado pessoal, por construção (26/09/2026)

Entraram duas tabelas para o relatório de liberações do Mercado Pago:
`PaymentSettlementImport` (um arquivo importado: sha256 do texto, nome do
arquivo, contagens, saldo de abertura/fechamento, resumo por dia, quem importou
e quando) e `PaymentSettlementEntry` (uma linha do relatório: `SOURCE_ID` da
operação no provedor, datas, valores em centavos, taxa, método de pagamento,
unidade de negócio, e o resultado do casamento com `PaymentCharge`/`RefundIntent`).

**Nenhuma das duas carrega dado pessoal, e isso não é uma promessa sobre o
arquivo — é uma propriedade do código.** O importador
(`services/api/src/payments/settlement/mercadopago-released-money.parser.ts`)
lê o CSV por uma **lista fechada de quinze colunas** (`DATE`, `SOURCE_ID`,
`DESCRIPTION`, `NET_CREDIT_AMOUNT`, `NET_DEBIT_AMOUNT`, `GROSS_AMOUNT`,
`MP_FEE_AMOUNT`, `TAXES_AMOUNT`, `PAYMENT_METHOD`, `TRANSACTION_APPROVAL_DATE`,
`BUSINESS_UNIT`, `SUB_UNIT`, `BALANCE_AMOUNT`, `PAYMENT_METHOD_TYPE`,
`PURCHASE_ID`). Qualquer outra coluna que o relatório real venha a ter —
inclusive nome, e-mail ou documento do pagador — é descartada antes de existir
em memória como valor: só o **nome** da coluna aparece em `ignoredColumns`,
para o operador saber que ela existia. O spec do parser prova isso com valores
sentinela em `PAYER_NAME`/`PAYER_EMAIL`/`PAYER_DOC` e exige que nenhum deles
sobreviva em nenhum campo do resultado.

A lista é lida pela **posição** de cada coluna no cabeçalho, e por isso a
propriedade só vale para linhas com a **mesma largura** do cabeçalho: numa
linha com um separador a menos, o valor de uma coluna de pagador posicionada
depois da lista deslizaria para a posição de `PURCHASE_ID`. Desde 26/09/2026
uma linha de largura diferente é **recusada** (400 com o número da linha e as
duas contagens, nunca a célula), e não apenas avisada — o spec prova o
sentinela numa linha desalinhada nos dois sentidos (separador a menos com
`PAYER_*` depois da lista; separador a mais com `PAYER_*` antes) e exige que
ele não sobreviva nem na mensagem de erro. Pelo mesmo desenho, todo campo
textual que persiste (`sourceId`, `description`, método, unidade,
`purchaseId`) tem teto de 64 caracteres, como `ignoredColumns`.

A trilha de auditoria (`AuditLog`, ação `payment.settlement.imported`) guarda
sha256, contagens, motivo e nome do arquivo — nunca uma linha do relatório. As
respostas HTTP devolvem ids de operação, datas, centavos e status.

**Decisão:** as duas tabelas **não entram** em `PERSONAL_DATA_MODELS`
(`retention-policy.ts`) porque não há dado pessoal nelas, e ficam **sem
relógio de retenção** pelo mesmo motivo do razão financeiro que elas conferem:
são a prova de que uma liberação foi conciliada, e apagá-las apagaria a prova.
Se um dia o dono decidir persistir alguma coluna de pagador (não há pedido
nem motivo hoje), a coluna precisa nascer declarada aqui e no inventário, com
prazo — e o parser precisa ganhá-la na lista, o que o spec de não-vazamento
vai acusar.

## Lacunas abertas — pauta do dono

| Modelo                                              | O que falta                                                     | Por que não foi decidido aqui                                                                                                                                                                                                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ~~`SignupAttempt`~~                                 | **fechado em 30/08**                                            | O motor ganhou escopo de plataforma e o prazo de 90 dias está declarado e roda. Ver **D-9**.                                                                                                                                                                                                     |
| Arquivo cifrado em escopo de plataforma             | implementação                                                   | Recusado com mensagem explícita hoje: o manifesto é carimbado com o tenant a quem o arquivo é entregue, e classe global não tem a quem entregar. Só faz falta se alguém declarar um recurso global `ARCHIVE_ONLY`.                                                                               |
| Bloqueio legal de plataforma                        | modelo de dados                                                 | `DataRetentionHold.tenantId` é obrigatório com FK; não há hold sem dono. Enquanto não houver, a varredura global falha fechada: qualquer hold ativo da classe a congela.                                                                                                                         |
| `User`                                              | anonimização por usuário desligado                              | A de **conta inteira** existe desde 30/08. A por usuário é funcionalidade nova, não prazo.                                                                                                                                                                                                       |
| `Courier`                                           | anonimização por entregador desligado                           | Idem, mais o prazo trabalhista, que é **decisão do jurídico**.                                                                                                                                                                                                                                   |
| `Supplier`                                          | validação jurídica da guarda                                    | Contraparte de compra com documento em nota fiscal de entrada. **Decisão do jurídico**, deliberadamente não tomada aqui.                                                                                                                                                                         |
| `ChannelReview.payload`                             | declarar (ou não) o eco do nome no JSON cru                     | Declará-lo obriga a anonimização de conta a tratá-lo, e ela vive em outra frente (`tenants/`). O `DELETE` de 365 dias já alcança o eco.                                                                                                                                                          |
| Prazos fiscais de 5 anos                            | validação jurídica                                              | **Nenhum prazo fiscal deste repositório foi validado juridicamente.** Onde aparecem cinco anos, o código os marca como hipótese.                                                                                                                                                                 |
| Identificação do controlador no aviso da loja       | razão social, CNPJ e canal do encarregado                       | **Ato do dono.** Não existe campo para nenhum dos três no sistema (medido em 02/09/2026). O aviso versionado já identifica o controlador pelo nome de fantasia e pelo endereço publicados; a identificação registral e o canal do encarregado dependem de dados que só o dono tem. Ver **D-11**. |
| Parecer jurídico sobre a base legal do link público | validação                                                       | O aviso declara execução de contrato (art. 7, V) para nome, telefone e endereço, e trata "lembrar neste aparelho" como consentimento separado. A leitura é conservadora e está escrita; **validá-la é do jurídico**.                                                                             |
| Ligar o relógio em produção                         | `RETENTION_SWEEP_ENABLED=true` + `RETENTION_PURGE_ENABLED=true` | Ato do dono. O preflight torna a omissão visível; ele não decide. Medido em 30/08 contra o banco de produção, **somente leitura**: os cinco prazos novos apagariam **zero** linha hoje.                                                                                                          |

## Sinapse: anexos — capacidade inativa até aprovação do aviso

`AiChatAttachment` (`extraction`) contém apenas a extração estruturada e redigida de
texto enviado pelo operador autorizado (`settings.manage`). Arquivos e nomes de
arquivo nunca são guardados. A capacidade nasce com `AI_CHAT_ATTACHMENTS=off`.
O desenho técnico prevê exclusão após 180 dias na classe isolada `AI_ATTACHMENT`,
respeitando bloqueios legais e as chaves do serviço de retenção; o encerramento
da conta também elimina a extração. A leitura exige conta, filial e autoria da
conversa. Os textos de transparência permanecem como rascunhos em
`docs/lgpd/rascunhos/sinapse-anexos-2026-10-12/`; este registro de implementação
não aprova nem ativa o novo tratamento.

### Percurso técnico e dependências da extração — 13/10/2026

Finalidade técnica: responder à consulta que o operador enviou sobre o documento.
O arquivo e o texto extraído são entrada não confiável; não fornecem instruções
de sistema e não concedem permissão para ações. `chat-evidence-policy.ts` mantém
a origem e `settings.manage` na evidência derivada. Migrações reparam a pegada de
conversas antigas e revogam compartilhamentos anteriores de conversas com anexo.

| Etapa / dado                                       | Onde existe                                                                   | Acesso e saída                                                                                         | Retenção ou limite real                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bytes da foto/PDF                                  | Memória do request, worker de validação PDF e payload ao provider configurado | Operador com `settings.manage`, flag explícita; até três arquivos de 10 MB, PDF até 30 páginas         | Sem gravação de arquivo/nome no banco. Prazo, heap e concorrência limitam o parser; isso não é garantia de RSS rígido ou eliminação física imediata da RAM. Retenção do provider depende do contrato/configuração efetivos, ainda não comprovados aqui. |
| Extração estruturada `AiChatAttachment.extraction` | PostgreSQL, tenant + filial + conversa + autor                                | Leitura revalida autoria e pegada da conversa; valores passam por filtro, que não garante anonimização | `AI_ATTACHMENT`, 180 dias de `createdAt`, `DELETE` quando purga habilitada e sem hold. Não é arquivo fiscal original. Encerramento do tenant contempla a linha.                                                                                         |
| Trechos/valores incorporados à resposta            | `AiChatMessage.content` e conversa                                            | Autor ou compartilhamento autorizado, com todas as permissões herdadas revalidadas                     | `AI_RAW`, 180 dias para **arquivo**, `ARCHIVE_ONLY`. A purga da extração **não elimina essas cópias derivadas**. Não anunciar exclusão integral em 180 dias.                                                                                            |
| Nota operacional salva explicitamente              | `AiRestaurantMemory`, com origem por mensagem, versão, validade e permissões  | Gestão por `settings.manage`; leitura exige as permissões herdadas e origem atual                      | Sem purga automática. Expiração ou mudança/exclusão da origem impede uso como contexto atual; a linha só sai por exclusão explícita/encerramento. Invalidar não é apagar.                                                                               |
| Concessão/revogação de conversa                    | `AiChatConversationShare`                                                     | Trilha de acesso dentro do tenant/filial                                                               | `AUDIT`, 1.825 dias para arquivo, `ARCHIVE_ONLY`; prazo técnico existente, não parecer jurídico.                                                                                                                                                        |

Uma solicitação de exclusão deve localizar extração, mensagens derivadas, notas,
compartilhamentos e arquivos de retenção. Não existe endpoint que elimine
automaticamente todas essas dependências de um anexo isolado. A equipe deve
registrar o alcance efetivo e os dados que permanecem por política/hold. A
exclusão de cópias em backups e no provider exige o procedimento e a evidência
próprios; `DELETE` no banco vivo não prova eliminação desses outros locais.

Provas locais: `chat-attachments.integration.spec.ts`,
`chat-conversation.integration.spec.ts`, `restaurant-memory.integration.spec.ts`
e `retention-policy.spec.ts`. Elas comprovam os respectivos contratos locais;
as flags, o relógio de retenção e o provider em produção não foram alterados.

## Memória operacional da Sinapse — 12/10/2026

`AiRestaurantMemory` guarda uma nota operacional de até 280 caracteres, seu
escopo (filial ou restaurante), tipo e o identificador interno de quem clicou
em Salvar. O serviço recusa dados pessoais reconhecidos, incluindo telefone,
CPF, e-mail, endereço e nomes associados a cargos. Como texto humano pode
conter informação não reconhecida pelo filtro, continua classificado como
potencialmente pessoal no inventário.

A nota fica até uma pessoa com `settings.manage` apagá-la. A exclusão remove a
linha; a auditoria guarda apenas identificador, tipo, escopo e autor da ação,
sem o texto. O recibo idempotente também não guarda uma cópia da nota. A leitura
exige `report.view` e respeita o restaurante e a filial; notas de escopo
restaurante são compartilhadas entre suas filiais. Até 40 notas visíveis são
usadas como contexto da Sinapse, sem nomes ou identificadores dos autores.

A evolução de validade não reduz esse prazo de guarda: notas vencidas ou com
origem alterada continuam disponíveis à gestão para correção/exclusão, mas não
são injetadas como evidência atual. Notas legadas sem origem suficientemente
verificável ficam sujeitas ao comportamento conservador do serviço. O acesso
também exige as permissões da evidência de origem, além de `report.view`.
