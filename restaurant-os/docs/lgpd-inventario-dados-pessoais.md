# Inventário de dados pessoais — tabela, campo, base legal, prazo, acesso

> **Versão 1 — 29/08/2026.** Política de retenção executável correspondente:
> `2026-08-29.v8` (`services/api/src/data-retention/retention-policy.ts`).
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

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `name`, `phone`, `email`, `birthDate` | Art. 7, V (execução de contrato) e IX (legítimo interesse do relacionamento) | Sem prazo automático — ver decisão **D-1** | `customer.view` (leitura), `customer.manage` (escrita e eliminação) |
| `preferences` (Json livre) | Art. 7, IX | idem | idem |
| `privacyConsentAt` | Art. 8 (registro do consentimento) | acompanha o cadastro | idem |
| `status` | — (não identifica) | — | idem |

**Eliminação:** `DELETE /customers/:id`, com confirmação pelo nome exato e
motivo escrito. Apaga a linha, apaga as notas por cascata, **redige** nome e
telefone em `Reservation` e `WaitlistEntry` (que guardam cópia própria) e
devolve um relatório do que sobrou e por quê.

**Acesso e portabilidade:** `GET /customers/:id/personal-data`.

**Correção:** `PATCH /customers/:id` (já existia).

### `CustomerNote` — o que a equipe escreve sobre a pessoa

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `note` (texto livre), `createdBy` | Art. 7, IX | acompanha o cadastro (cascata) | `customer.view` / `customer.manage` |

Texto livre sobre uma pessoa é mais sensível que a ficha: "reclamou da conta",
"não gosta de cebola". Nunca sai por relógio isolado — sairia a nota sem a ficha
ou a ficha sem a nota.

### `PublicOrderTicket` — o pedido do link público

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `customerName`, `customerPhone`, `customerNote` | Art. 7, V | **180 dias** (DELETE automático) | escrita anônima pelo link; leitura sob `order.create` |
| `addressLabel`, `addressStreet`, `addressNumber`, `addressComplement`, `addressDistrict`, `addressCity`, `addressState`, `addressPostalCode`, `addressReference` | Art. 7, V | 180 dias | idem |
| `latitude`, `longitude` | Art. 7, V | 180 dias | idem |
| `sourceIpHash` | Art. 7, IX (antifraude); IP **nunca** é gravado em claro | 180 dias | idem |

**Exceção fiscal, escrita em SQL:** ticket com `PaymentCharge` ou `RefundIntent`
vinculado fica fora da purga. Evidência financeira vence minimização.

### `DeliveryOrder` — a entrega

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `customerName`, `phone` | Art. 7, V | **730 dias** (DELETE automático) | `delivery.view` / `delivery.manage` |
| `addressLine`, `neighborhood` | Art. 7, V | 730 dias | idem |
| `latitude`, `longitude`, `arrivedLatitude`, `arrivedLongitude` | Art. 7, V | 730 dias | idem |
| `routeGeometry` (Json) — o traçado até a porta | Art. 7, V | 730 dias | idem |

A nota e a conta continuam no `Order`/`Bill`, que esta purga **não** toca:
`DeliveryOrder` aponta para `Order`, e não o contrário. Entrega com estorno
vinculado fica pela obrigação fiscal.

### `DeliveryProofPhoto` — a foto da entrega

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `bytes` (JPEG dentro do Postgres), `latitude`, `longitude` | Art. 7, IX (prova de entrega) | **90 dias** (DELETE automático) | nenhum caminho hoje — ver decisão **D-3** |

### `Reservation` e `WaitlistEntry` — cópias próprias

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `Reservation.name`, `.phone`, `.notes` | Art. 7, V | **sem prazo automático** — lacuna aberta | `reservation.manage` |
| `WaitlistEntry.name`, `.phone`, `.notes` | Art. 7, V | **sem prazo automático** — lacuna aberta | `waitlist.manage` |

Estas duas colunas **não são projeções** do `Customer`: são preenchidas na
criação da reserva e sobrevivem ao `onDelete: SetNull`. A eliminação por pedido
do titular já as redige; o que falta é prazo para a reserva de quem nunca teve
cadastro.

### `Order` e `CouponRedemption`

| Campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `Order.customerName`, `.customerPhone` | Art. 7, II (obrigação fiscal) | **sem prazo automático** — lacuna aberta | `order.view` |
| `CouponRedemption.customerPhone` | Art. 7, IX (teto por pessoa do cupom) | cascata com o ticket público; resgate de balcão sem prazo | `report.view` |

### Canal de marketplace

| Modelo / campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `ChannelOrderLink.customerDocument` (CPF/CNPJ), `.customerPhoneLocalizer`, `.courierName`, `.courierPhotoUrl` | Art. 7, V | **sem prazo** — depende do contrato com o parceiro | `settings.manage` |
| `ChannelDriverRequest` — `.addressStreet/Number/Complement/District/City/State/PostalCode`, `.customerPhone` | Art. 7, V | cascata com `DeliveryOrder` quando há vínculo | `delivery.manage` |
| `ChannelReview.customerName` | Art. 7, IX | **sem prazo** — depende do contrato | `report.view` |

---

## 2. Entregador

| Modelo / campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `Courier.name`, `.phone`, `.document`, `.plate` | Art. 7, V (contrato) | **sem prazo** — vínculo trabalhista tem prazo próprio | `delivery.courier.manage` |
| `CourierRunToken.lastLatitude`, `.lastLongitude`, `.tokenHash` | Art. 7, V | **30 dias** (DELETE automático) | nenhum caminho hoje — ver decisão **D-3** |

O link do entregador vive 16 horas (`COURIER_RUN_TTL_MS`). Trinta dias cobrem a
investigação de um turno contestado e nada além disso.

---

## 3. Funcionário e usuário do sistema

| Modelo / campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `User.name`, `.email` | Art. 7, V | **sem prazo** — ver lacuna abaixo | `user.view` / `user.manage` |
| `AccountActionToken.requestedIpRef`, `MfaLoginChallenge.ipRef` | Art. 7, IX (segurança) | pseudonimizado na origem; nunca IP em claro | `audit.view` |
| `MultiFactorCredential.secretCiphertext`, `MfaEnrollment.secretCiphertext` | Art. 7, IX | cifrado com `MFA_ENCRYPTION_KEY` | ninguém lê em claro |
| `AuditLog.userId` + 70 outras colunas de ator | Art. 7, II e IX | 1.825 dias, `ARCHIVE_ONLY` | `audit.view` |
| `SaasBillingCustomer` — `.displayName` (identifica o **lojista**, não o cliente final) | Art. 7, V | ledger comercial, obrigação fiscal | `settings.manage` |

**Lacuna do `User`:** desativação existe, eliminação não — e apagar o usuário
apagaria a autoria da trilha de auditoria. O caminho correto é **anonimização**
do ator, não `DELETE`. Decisão pendente do dono.

**A trilha não guarda o valor do dado.** Desde 26/08/2026
(`audit-personal-data-redaction.ts`), `AuditLog.before`/`after` gravam
`<redigido>` no lugar de nome, telefone, e-mail, documento e endereço. A trilha
guarda **que** o telefone mudou, e não **qual** era. Sem isso, nenhuma
eliminação deste sistema seria real.

---

## 4. Fornecedor

| Modelo / campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `Supplier.name`, `.phone`, `.email`, `.document` | Art. 7, V e II | **sem prazo** — ligado a compras e obrigação fiscal | `supplier.manage` |

---

## 5. Quem ainda não é cliente

| Modelo / campo | Base legal | Prazo | Quem acessa |
| --- | --- | --- | --- |
| `SignupAttempt.email`, `.restaurantName`, `.ownerName`, `.requestIpRef` | Art. 7, IX | **sem prazo** — lacuna aberta | plataforma (super-admin) |
| `ProvisionAttempt.ownerEmail`, `.tenantName` | Art. 7, IX | **sem prazo** — lacuna aberta | plataforma (super-admin) |
| `EmailSuppression.email` | Art. 7, II (respeitar a oposição) | **permanente por desenho** | plataforma |
| `EmailDeliveryAttempt.recipient` | Art. 7, IX | **sem prazo** — lacuna aberta | plataforma |

`SignupAttempt` é o dado com a menor justificativa de guarda do sistema inteiro
— gente que tentou se cadastrar e nunca virou cliente — e o candidato mais claro
ao próximo prazo curto.

`EmailSuppression` é a exceção legítima: a lista de quem pediu para **não**
receber e-mail só cumpre sua função enquanto existir. Apagá-la é voltar a
enviar.

---

## 6. O que sai do sistema (subprocessadores no caminho do dado pessoal)

| Destino | O que sai | Estado em 29/08/2026 |
| --- | --- | --- |
| Mapbox | endereço para geocodificação e rota | ativo, com conta e contrato |
| Nominatim / OpenStreetMap público | endereço completo na query string | **cortado em 29/08** — ver decisão **D-4** |
| Mercado Pago | valor, referência do pedido e dados de cobrança | ativo |
| iFood | pedido, endereço e documento do cliente do marketplace | homologação pendente |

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

| Recurso | Prazo | Justificativa |
| --- | --- | --- |
| `PublicOrderTicket` | 180 dias | Cobre contestação de entrega e reincidência de fraude. Depois disso a finalidade acabou, e o que resta é nome, telefone e endereço de quem talvez nunca tenha comprado. |
| `DeliveryOrder` | 730 dias | Dois anos é o horizonte em que o restaurante ainda compara desempenho de entrega ano a ano. A nota e a conta ficam no `Order`/`Bill`. |
| `DeliveryProofPhoto` | 90 dias | A contestação "não recebi" morre em semanas. Um vazamento desta tabela é um álbum de endereços residenciais. |
| `CourierRunToken` | 30 dias | O link vive 16 horas; 30 dias cobrem um turno contestado. |

A exceção fiscal não é uma nota de rodapé: está escrita como predicado SQL
(`NO_MONEY_ATTACHED_TICKET`, `NO_MONEY_ATTACHED_DELIVERY`). Registro com
cobrança ou estorno vinculado nunca entra na purga.

### D-3 — As duas tabelas mortas **ficam**, com prazo armado (29/08/2026)

`CourierRunToken` (última posição do entregador) e `DeliveryProofPhoto` (foto da
entrega com coordenadas) não têm **nenhum** accessor Prisma em todo o
repositório — medido em 29/08/2026. Os helpers `delivery/courier-run.ts` são
usados apenas pelo próprio spec. São tabelas desenhadas e nunca ligadas.

**Opções e a escolha.** Derrubá-las por migration seria irreversível e apagaria
duas funcionalidades projetadas (link do entregador com posição ao vivo, prova
de entrega), forçando quem as implementar a reconstruir o modelo. O risco de
privacidade de uma tabela **vazia** é zero; o risco real é o dia em que alguém
liga a funcionalidade e o dado começa a entrar sem prazo nenhum.

**Decisão:** declarar a retenção agora. A armadilha é desarmada em avanço, sem
custo e sem perda de desenho. Nenhuma migration foi criada nesta onda.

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

---

## Lacunas abertas — pauta do dono

| Modelo | O que falta | Por que não foi decidido aqui |
| --- | --- | --- |
| `Reservation`, `WaitlistEntry` | prazo automático | Precisa de horizonte de negócio (quanto tempo o restaurante quer lembrar de um no-show). |
| `Order` | prazo | A purga arrastaria itens, conta e pagamento; exige prova de que relatório e conciliação sobrevivem. |
| `User` | anonimização do ator | `DELETE` apagaria a autoria da auditoria; o caminho é anonimizar, e isso é uma funcionalidade nova. |
| `Courier`, `Supplier` | prazo | Vínculo trabalhista e obrigação fiscal têm prazos próprios, e não são de 5 anos por padrão. |
| `SignupAttempt`, `ProvisionAttempt`, `EmailDeliveryAttempt` | prazo curto | Decisão simples e ainda não tomada; candidato à próxima onda. |
| `ChannelOrderLink`, `ChannelReview` | prazo | Depende do contrato com o iFood, que não está homologado. |
| Ligar o relógio em produção | `RETENTION_SWEEP_ENABLED=true` + `RETENTION_PURGE_ENABLED=true` | Ato do dono. O preflight torna a omissão visível; ele não decide. |
