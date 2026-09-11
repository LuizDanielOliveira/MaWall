# Homologação iFood — runbook para passar de primeira

> Escrito em 22/08/2026 a partir da doc oficial (developer.ifood.com.br, lida
> por trechos indexados — o portal bloqueia fetch direto) e de uma auditoria
> de 6 dimensões do código no HEAD `ff20c0ef`. Tudo que está aqui como "nosso
> comportamento" foi lido no código ou provado no sandbox; o que ainda não foi
> provado está marcado como **A PROVAR**.
>
> **Documento irmão (29/08):** `docs/homologacao-ifood.md` é o dossiê **módulo a
> módulo** — o que cada homologação cobra, a âncora real no código
> (arquivo:linha), o que é do dono e as evidências a guardar. Este runbook
> responde *como passar* (o passo a passo do dia); o dossiê responde *o que
> existe e onde*. Os dois não se repetem de propósito.

## 0-bis. O QUE A CONTA PROFISSIONAL TEM EM 09/09/2026

> Escrito lendo as telas do Portal com a conta Profissional (CNPJ do MaWall)
> recem-criada. **A primeira versao deste bloco, escrita minutos antes, estava
> errada**: afirmava que nao havia credencial nenhuma na conta e que existia um
> impasse entre "credencial so depois da homologacao" e "homologacao exige
> integracao pronta". O impasse NAO existe, e a causa do erro foi ler a aba
> Credenciais de um app recem-criado sem olhar a LISTA de aplicativos.

**A conta ja nasce com dois aplicativos de teste**, provisionados pelo iFood:

| App | Tipo | Categoria | Credenciais | Modulos |
| --- | --- | --- | --- | --- |
| `MAWALL TECNOLOGIA LTDA - Teste (C)` | Centralizado | TEST | **`clientId` e `clientSecret` visiveis na aba Credenciais** | TODOS, e travados |
| `MAWALL TECNOLOGIA LTDA - Teste (D)` | Distribuido | TEST | idem | idem |

A descricao deles diz o contrato: *"Aplicativo exclusivo para testes com
permissao na sua loja de teste. Nao e possivel alterar modulos nem solicitar
acesso a outros merchants."* Os checkboxes de modulo aparecem marcados e
desabilitados.

**CONSEQUENCIA PRATICA: o ensaio do §4 nao depende de homologacao nem de
chamado.** A credencial de sandbox e a do app **Teste (C)** — Centralizado, que
e o tipo que este codigo fala (`grantType: 'client_credentials'`,
`ifood.adapter.ts:6560`). Os nove cenarios de ensaio podem rodar hoje.

**O app proprio (`MaWall PDV — Homologação`, criado em 09/09) e outra coisa:** e
o que sera homologado para valer, e a aba Credenciais dele diz *"Esse aplicativo
possui o modulo de pedidos habilitado. Esse modulo requer a homologacao do
aplicativo para somente depois disponibilizar as credenciais"*. O card manda
"abrir um ticket"; a tela Homologacao anuncia um wizard automatizado de **cinco
etapas** (Testar conectividade, Receber e confirmar pedidos, Cancelar pedidos,
Despachar pedidos, Validar pedidos, ~10 min, com capturas de tela como
comprovacao). Qual dos dois caminhos vale para o modulo Order **nao esta
resolvido** — e a tentativa e uma por app a cada 4 h, entao a pergunta vai por
chamado, nao por clique.

**Cadastro do app proprio, decidido em 09/09/2026:** tipo **Centralizado** (o
unico que o codigo fala, e o unico que aceita webhook — §4c); categoria **PDV**;
modulos **Order + Events + Merchant**, e so esses tres, verificados contra o
codigo:

| Modulo | Veredito | Ancora |
| --- | --- | --- |
| Order | obrigatorio | as 5 etapas batem em `/order/v1.0` (`ifood.adapter.ts:3341`, `:4624`, `:4701`, `:5977`) |
| Events | obrigatorio | a etapa 1 **e** o polling (`ifood.adapter.ts:757-758`, header em `:3384`) |
| Merchant | obrigatorio | o poller so le conexao `ACTIVE`/`DEGRADED` (`integration-sync.service.ts:576-583`); o unico caminho para sair de `DRAFT` e `test()` (`integration-connections.service.ts:601`), que faz `GET /merchant/v1.0/merchants` (`ifood.adapter.ts:1986-1991`). Sem o escopo, 403 e a conexao nunca fica viva. |
| Catalog, Review, Shipping | fora | usados pelo produto, nenhum no caminho do wizard |
| Analytics | fora | **zero chamadas no repositorio**; as duas mencoes no adapter (`:1292`, `:6588`) sao comentario sobre TTL de token |

**A tabela do §2 tem oito passos e envelheceu**: o wizard anunciado hoje tem
cinco, nao ha passo "Concluir", e "Validar pedidos" nao existia la.

## 0. Decisão de escopo (dono)

| Módulo | Processo oficial | Aplica-se a nós? | Ordem sugerida |
| --- | --- | --- | --- |
| **Order** (+ Events) | Wizard self-service no Portal (Homologação > Nova homologação), 8 passos, relatório na hora, **1 tentativa por app a cada 4 h**, depois análise final de especialistas. (Portal antigo: chamado + sessão de ~45 min, 15 dias por reprovação.) | **Sim — é o que libera produção.** | 1º |
| **Catalog** | Chamado + reunião com analista; demonstra pela UI final (curl isolado cancela a reunião); 15 dias por reprovação. | Sim (publicamos cardápio). | 2º |
| **Merchant** | Chamado + checklist de endpoints (merchants, status, interruptions, opening-hours). | Sim (painel "Loja no iFood"). | 2º (pode ir junto do Catalog) |
| **Financial** | Chamado + formulário + reunião; exige TODAS as APIs (Sales, Financial Events, Reconciliation, On-Demand, Settlement, Anticipation); integração parcial = rejeição. | Sim — **as 6 APIs construídas e provadas no sandbox em 22/08** (aba "Financeiro" da conexão; ver §4b). | 3º — chamado + reunião |
| **Review** | Chamado + checklist; precisa de avaliações recentes 2–3 dias antes. | Sim (já respondemos avaliações). | 3º |
| **Logistics** | Chamado + sessão; critérios para **integradora logística que entrega em nome do lojista** (excludeHeartbeat, assignDriver > goingToOrigin > arrivedAtOrigin > dispatch > arrivedAtDestination, verifyDeliveryCode). | **Provavelmente não.** Loja com entrega própria fecha o ciclo pelo Order (`dispatch` com `deliveredBy: MERCHANT`). | Só se um dia formos operador logístico |
| **Shipping** (Sob Demanda) | Processo padrão por chamado. | Opcional (diferencial já construído). | Depois do Order |

Conta **Profissional (CNPJ)** é obrigatória em todos. O app de **teste** é
homologado; o app de **produção** só é criado depois (Order NÃO pode ser
adicionado a um app existente — exige app novo + homologação).

## 1. Pré-requisitos do nosso lado (checklist antes de abrir o wizard)

Ambiente onde o wizard vai rodar (o portal gera pedidos de teste para a loja
de teste; nosso sistema precisa estar pollando essa loja):

- [ ] `NODE_ENV` **≠ production** (em produção o stop-ship `INT_01_NOT_CERTIFIED`
      desliga `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED` e **não existe poller**).
      Usar o ambiente local (como em 21–22/08) ou um staging com o mesmo SHA.
- [ ] `IFOOD_ENABLED=true`, `INTEGRATION_WRITES_ENABLED=true`,
      `INTEGRATION_SYNC_ENABLED=true` (literal), `BACKGROUND_JOBS_MODE=queue`
      com role `all` (inline NÃO arma o scheduler).
- [ ] Conexão iFood da filial **ACTIVE** (`b44702e9…` = Urso 2 / Matriz), com
      `merchantId` da loja de teste e credenciais do app de teste.
- [ ] **Só uma conexão** pollando a loja de teste (a "Restaurante Demo" está
      PAUSED — duas conexões disputam o ack e duplicam pedidos).
- [ ] Autoridade ORDER = `RESTAURANT_OS_SOR` com `ownsOrderLifecycle`
      (materializa, abre comanda, comanda de estoque conforme matriz).
- [ ] Catálogo **publicado** (não só vínculos manuais): o item
      `catalog_published` da prontidão precisa estar READY. Pedido de teste
      usa itens do catálogo da loja de teste; com itens genéricos
      ("PRODUTO 1 - NÃO ENTREGAR…") os vínculos por nome já existem.
- [ ] Comissão configurada (12% / 23% / 3,2% são os presets oficiais; trocar
      pelos números do contrato antes de produção).
- [ ] `autoAcceptOrders` **desligado** na conexão durante o wizard: o passo
      "confirmar" é seu, e com aceite automático o roteiro "status alterado
      no Gestor de Pedidos" vira corrida (409 no nosso confirm).
- [ ] Painel de prontidão (`/api/integrations/readiness`): `connection_active`,
      `polling_recent`, `orders_awaiting_reprocess`, `products_unmapped`,
      `cancellation_reasons`, `disputes_pending` todos READY.
- [ ] Impressora/PDF da comanda configurada (o analista pede para ver a comanda).
- [ ] Internet estável; tela do sistema aberta em **Central de Pedidos**, com
      som ligado; KDS aberto em outra aba; `Integrações > iFood > Saúde` numa
      terceira.

## 1-bis. O wizard do Portal, como ele aparece de fato (observado em 09/09/2026)

O runbook antigo descrevia o caminho do **chamado de suporte**, que é como o
portal antigo funcionava. O portal atual tem uma aba **Homologação** com um
assistente próprio, e é por ele que se passa. Sequência observada na conta
Profissional do MaWall:

1. **Escolha do aplicativo.** O assistente lista os apps da conta — os dois de
   teste que vêm com a conta (`Teste (C)` Centralizado, `Teste (D)` Distribuído)
   e os que você cadastrou. O app próprio aparece aqui assim que é criado.
2. **Confirmação dos módulos.** Um modal mostra os módulos daquele app. É uma
   conferência, não uma edição: se faltar módulo, o caminho é voltar ao cadastro
   do app.
3. **Loja e tipo de integração.** Escolher a loja de teste e entre **Polling** e
   **Webhook**. Escolher **Polling** — é o que está provado no sistema
   (`integration-sync.service.ts`); webhook exige URL pública HTTPS e é opcional
   (§4c).
4. **O assistente abre em "Etapa 1 de 5"** e conduz os testes. O conteúdo dessas
   cinco etapas é o que a §2 abaixo detalha critério por critério.

### Sobre as credenciais

Um app **recém-criado não mostra `clientId`/`clientSecret`** na aba Credenciais
— eles aparecem depois. Os **dois apps de teste da conta já nascem com as duas
credenciais visíveis**, e é com a do `Teste (C)` que o ensaio da §4 pode rodar
hoje, sem esperar nada.

O `clientSecret` **não pode ser lido de novo** depois de copiado. Ele vive em
três lugares e só neles: o gerenciador de senhas do dono, o painel da Railway do
serviço de homologação, e a tela de Integrações do MaWall — digitado por quem
tem o segredo, nunca colado num chat, ticket ou log. Vazar obriga a rotacionar,
e rotacionar mata o polling com 401 no meio do ensaio.

### Uma credencial ou uma por cliente?

O tipo **Centralizado** usa `client_credentials` e tem **uma credencial para o
integrador inteiro** (`ifood.adapter.ts:6560`). Os lojistas não trazem
`clientId`/`clientSecret` próprios: eles **autorizam** o integrador por CNPJ, em
Permissões, e o que varia por loja é o `merchantId`.

Hoje o código resolve a credencial **por conexão**
(`ifood.adapter.ts:6505`, `this.secrets.resolve(context.secretRef, …)`), o que
funciona mas obriga a repetir a mesma credencial em cada filial. Mover para o
nível de plataforma é dívida registrada — vale fazer **antes do segundo
cliente**, não depois.

## 2. O que o wizard testa e o que fazer em cada passo

Fonte: critérios oficiais do módulo Order/Events. Coluna "nosso lado" = onde
clicar e o que o analista vai ver.

| # | Passo do wizard | Critério oficial | Nosso lado |
| --- | --- | --- | --- |
| 1 | Selecionar app de teste, loja de teste, tipo **Polling** | — | Nada a fazer. Não escolher Webhook (exige URL pública HTTPS; polling é o que está provado). |
| 2 | Conectividade | Polling a cada 30 s com `x-polling-merchants`; ack de TODOS os eventos, uma vez, logo após persistir; 204 = vazio. | Automático. Evidência: `IntegrationSyncCursor.updatedAt` andando a cada ~30 s; `Saúde` mostra "leitura de eventos há menos de 5 min". |
| 3 | Pedido imediato: **receber** | Materializar em ≤30 s; exibir tudo (§3). Detalhe 404 logo após o evento → retry com backoff até 10 min (corrigido em 22/08: antes confirmávamos o evento e perdíamos o pedido). | A campainha toca e o pedido aparece em **Central de Pedidos > Aguardando**. Não precisa recarregar. |
| 4 | **Confirmar** | Até **8 min** do `createdAt` — **em DELIVERY e TAKEOUT, imediato E agendado** (ver nota 2). 202 assíncrono; o CFM volta pelo polling. | Clicar **Aceitar**. Diário: `ACCEPT_ORDER SUCCEEDED`; comanda abre na cozinha; evento CFM fecha o laço. Cronômetro do SLA na fila (22/08; passou a valer para o agendado em 29/08). |
| 5 | **Cancelar** (pedido imediato) | `GET cancellationReasons` **dinâmico** (hardcode reprova) → operador escolhe → `POST requestCancellation` com `cancellationCode` → refletir CANCELLED / CANCELLATION_REQUEST_FAILED. | Pedido novo: **Recusar** (abre a lista ao vivo). Pedido já aceito: **Cancelar no iFood** (22/08 — antes não existia caminho pelo parceiro). Mensagem honesta: "cancelamento solicitado"; o CAN do polling fecha. |
| 6 | **Despachar** | `POST dispatch` com entrega própria (`deliveredBy MERCHANT`); TAKEOUT usa `readyToPickup` e nunca `dispatch`; entrega do iFood nunca recebe nosso dispatch. | Cozinha: **Marcar pronto** e o passe PARA em Pronto — pedido do iFood não tem **Entregue ao salão** (desde 11/09/2026 o KDS mostra "Pronto · aguardando despacho" e o servidor recusa com `KITCHEN_DELIVER_CHANNEL_ORDER`; foi esse toque que escondeu o despacho dos pedidos 6374, 6230 e 7936). TAKEOUT/DINE_IN: botão **Avisar o iFood** no passe = readyToPickup, nunca despacho. Saída para entrega pela **Central de Rotas** (despacho) ou **Saiu para entrega** no detalhe do pedido = `POST /api/channel-orders/:id/dispatch` (quem não usa a Central; exige header `idempotency-key`). Diário: `DISPATCH_ORDER SUCCEEDED` (provado 21/08). |
| 7 | **Concluir** | Entrega própria: o iFood conclui sozinho após o dispatch (evento CON); entregador pode confirmar em confirmacao-entrega-propria.ifood.com.br com o **localizador**. | Nada a clicar. CON → pedido local DELIVERED. |
| 8 | Relatório | Aprovado → análise final de especialistas → orientação para o app de produção. Rejeitado → corrigir e tentar de novo **4 h** depois. | Guardar o relatório em `docs/releases/`. |

Critérios adicionais que o avaliador (ou a análise final) olha:

- **Pedido AGENDADO** (orderTiming SCHEDULED) — **nota 2, corrigida em
  29/08**: confirmar em até **8 min do `createdAt`**, igual ao imediato. O
  critério oficial (Order > homologação, "Confirmação de pedidos") diz:
  *"Confirme pedidos dentro do SLA máximo de 8 minutos para pedidos DELIVERY e
  TAKEOUT, independente do orderTiming (imediato ou agendado)."* Esta linha
  dizia "confirmar até 8 min após `preparationStartDateTime`" — leitura errada
  que virou código: `orders.utils.ts` calculava o prazo do agendado a partir do
  `preparationStartAt`, então um pedido que chegava agora para amanhã não
  acionava cronômetro nem chip de vencendo. Se o avaliador criar um agendado e
  esperar 8 minutos, ninguém era avisado. Corrigido em 29/08 (prova de
  comportamento: `apps/web/src/lib/channel-acceptance-sla-clock.test.mjs`).
- **São DOIS relógios e os dois continuam valendo.** O `preparationStartAt`
  não move o prazo de ACEITE; ele governa a COZINHA: **nunca** abrir cozinha
  nem anunciar preparo antes da hora (corrigido 22/08 para pedido sem praça de
  produção); `startPreparation` na hora. Nosso lado: chip **AGENDADO** na fila
  (a hora combinada), cronômetro de aceite de 8 min contado da chegada,
  Aceitar grava SENT sem comanda, o tick abre a comanda na hora; alarme no
  preparationStart. Enquanto o pedido está DRAFT quem fala é o cronômetro de
  aceite; o atraso de produção não existe para DRAFT — nunca há dois avisos de
  atraso no mesmo card.
- **Status alterado por outro app**: confirmar/cancelar no **Gestor de
  Pedidos web** da loja de teste → nossa fila reflete no polling seguinte
  (CFM promove sem re-confirmar; CAN cancela pedido, comanda e itens; diário
  reconciliado pelo evento — 22/08).
- **Plataforma de Negociação**: HANDSHAKE_DISPUTE → card com prazo regressivo,
  aceitar (com motivo)/recusar (motivo)/contraproposta (REFUND,
  ADDITIONAL_TIME); HANDSHAKE_SETTLEMENT fecha. **A PROVAR**: o sandbox pode
  não disparar disputa — mostrar a tela e o código se o avaliador perguntar.
  - **Corrigido em 03/09/2026 — o ACEITE ia com corpo vazio**. O adapter
    serializava literalmente `'{}'` em todo `POST /disputes/{id}/accept`. O
    comentário do código dizia que a sonda de 31/07 havia validado esse corpo;
    **não havia**: a sonda usou um `disputeId` inexistente, e o
    `DISPUTE_NOT_FOUND` vem ANTES de o parceiro olhar o corpo — só o roteamento
    foi provado. A doc da Plataforma de Negociação é explícita: o payload só é
    enviado quando o evento traz `metadata.acceptCancellationReasons`, e aí
    `reason` é **obrigatório** (um dos códigos daquela lista) com
    `detailReason` opcional. Numa disputa real isso era 400
    `DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT` com o prazo correndo. Agora a tela
    mostra os motivos DO EVENTO (nunca uma lista local), o backend recusa antes
    da rede o motivo fora da lista, e o `metadata.timeoutAction` aparece no
    card dizendo o que o silêncio decide — aceitar (reembolsar) ou rejeitar.
- **Cota de cancelamento (novo em 03/09/2026)**. A doc do parceiro: no máximo
  **5 eventos por usuário e por código de cancelamento a cada 12 h**
  (`CANCELLATION_REQUESTED` e `CANCELLATION_REQUEST_FAILED`); da sexta em
  diante a tentativa é **ignorada** — não gera evento e não devolve erro útil.
  O sistema não contava nada: numa noite ruim a loja batia o teto com o mesmo
  código, o pedido ficava CANCELLED aqui e **vivo no iFood**, com o cliente
  esperando. Agora cada motivo do catálogo chega com a cota (usado, restante,
  quando volta a subir), a faixa de aviso é 4 de 5, o motivo esgotado não é
  selecionável, e `reject`/`cancelAccepted` recusam com 409
  `CHANNEL_CANCELLATION_QUOTA_EXHAUSTED` **antes** de qualquer efeito local —
  a saída é trocar de código, porque a cota é por código. Linha `ABANDONED` do
  diário não gasta cota (nunca virou requisição).
- **Duplicados/fora de ordem**: at-least-once, sem ordem; dedupe por efeito
  (vínculo único por pedido; terminal não regride).
- **Token**: renovado só perto de expirar (cache com 30 s de folga; 401 força
  um token novo uma vez — 22/08). **Rate limit**: 429 → backoff + Retry-After.
- **Uso indevido** (vale para a métrica pós-homologação): erro ≤2% em
  /orders/{id}, /confirm, /requestCancellation; ≤1% em /events:polling; ACK
  ≥95%; **nunca consultar o mesmo pedido >10 vezes** (nosso retry de 404 tem
  orçamento de 9 leituras em ~10 min).

## 3. Exibição obrigatória — onde cada campo aparece

| Campo (payload) | Fila (campainha/card) | Detalhe do pedido | Comanda impressa |
| --- | --- | --- | --- |
| Bandeira do cartão / pago no app vs cobrar na entrega | — | ✅ | ✅ bloco ENTREGA (22/08) |
| Troco (`cash.changeFor`) | — | ✅ | ✅ (22/08) |
| Cupom com patrocinador (IFOOD/MERCHANT) | — | ✅ | ✅ (22/08) |
| CPF/CNPJ na nota | — | ✅ | ✅ (22/08) |
| Observações dos itens | — (ver nota 1) | ✅ | ✅ |
| **Observações da entrega** em destaque | ✅ destaque (22/08) | ✅ seção própria (22/08) | ✅ seção ENTREGA (22/08) |
| displayId / localizador / código de coleta | ✅ (22/08) | ✅ | ✅ (22/08) |
| Endereço + complemento + referência | — | ✅ | ✅ (22/08) |
| Janela do agendado | ✅ chip | ✅ | ✅ (22/08) |

**Nota 1 — observações dos itens não aparecem na fila (corrigido em 29/08).**
Esta linha dizia "✅ (22/08)" na coluna Fila e era falsa. A campainha
(`apps/web/src/features/commerce/StorefrontAlert.tsx`) normaliza cada linha do
pedido como `{ key, quantity, name }` e renderiza só `{quantity}× {nome}`; o
campo `note` da chamada é fixado em `null` para pedido de canal. O `notes` do
item viaja na API (`AwaitingChannelOrder.items[].notes`) e é descartado ali.

O critério do iFood **continua atendido**, por três superfícies:
`OrderItemsList.tsx` (detalhe do pedido, `.order-item-note`), `KdsTicketCard.tsx`
(KDS, `.kds-ticket-note`) e `TicketDocument.tsx` (comanda impressa,
`.doc-ticket-note`) — todas com `white-space: pre-line`, prendido por
`channel-homologation-contract.test.mjs`. Quem aceita pela campainha não lê a
observação do item ali; ela chega a quem produz. Se o avaliador exigir a
observação já na tela de aceite, é uma linha a abrir — não uma linha a marcar
como pronta.

## 4. Ensaio no sandbox (fazer ANTES de abrir o wizard)

Cada linha é um pedido de teste gerado no Portal (Testes > Gerar pedido de
teste; o modo manual permite cenários como agendado, takeout, dinheiro com
troco, cupom). Registrar resultado e `ProviderCommandJournal`.

1. Imediato DELIVERY, pagamento no app → receber → Aceitar → KDS → Entregue →
   despachar → CON. **Provado 21/08** (#3683): ACCEPT_ORDER, START_PREPARATION,
   DISPATCH_ORDER SUCCEEDED.
2. Imediato → Aceitar → **Cancelar no iFood** com motivo da lista → CAN volta →
   pedido/comanda/itens cancelados. **A PROVAR** (código novo de 22/08).
3. Imediato → **Recusar** com motivo → CAN. **A PROVAR no sandbox atual**
   (provado em julho).
4. Agendado (manual) → chip AGENDADO → Aceitar → comanda só na hora →
   startPreparation na hora → despachar. **A PROVAR**.
5. Confirmar no **Gestor de Pedidos** da loja de teste → fila local promove
   sem re-confirmar (diário ACCEPT_ORDER fechado por `partner-event:CFM`).
   **A PROVAR**.
6. Cancelar no Gestor de Pedidos → CAN → cancela local + auditoria
   `channel_order.cancelled_by_partner`. **A PROVAR**.
7. Dinheiro com troco + cupom iFood + observação de item + observação de
   entrega → conferir fila, detalhe e comanda impressa. **A PROVAR**.
8. TAKEOUT (se o gerador permitir) → Aceitar → KDS pronto → botão **Avisar o
   iFood** no passe (readyToPickup) → nunca despachar. **A PROVAR**.
9. Derrubar a API por 2 min com pedido pendente → subir → nada duplica, ack
   só depois do commit (22/08). **A PROVAR**.

## 4b. Ensaio do módulo Financeiro (sandbox, antes de abrir o chamado)

O sandbox só responde o Financial v3 com o header `x-request-homologation: true`
(sem ele: 404/400 — foi a "parede" de 31/07). O header é **ambiente**, não
configuração de conexão: `IFOOD_FINANCIAL_HOMOLOGATION_HEADER=true` no `.env`
local durante a homologação; em produção fica `false` (a credencial homologada
responde sem ele). Shapes provados por sonda em 22/08/2026
(`services/api/scripts/probe-ifood-financial*.ts`):

| API | Rota | Limite | O que a tela mostra |
| --- | --- | --- | --- |
| Sales | `GET /financial/v3.0/merchants/{m}/sales?beginSalesDate&endSalesDate&page` | **8 dias** por consulta (400 acima) | Vendas com sacola, comissão, taxa de pagamento, taxa de serviço, subsídio e saldo por pedido, ao lado da **nossa** estimativa e da divergência; exportação CSV |
| Financial Events | `GET .../financial-events?beginDate&endDate&page&size` | 33 dias | Eventos com `trigger`, competência, período de apuração, responsável, **data esperada de repasse** e impacto no repasse |
| Reconciliation | `GET .../reconciliation?competence=YYYY-MM` → `{downloadPath, createdAt}` (CSV.gz, 32 colunas, `impacto_no_repasse`) | mês | Resumo (lançamentos, pedidos, líquido conciliado = soma das linhas SIM), por tipo, amostra e link para baixar |
| On-Demand | `POST .../reconciliation/on-demand?beginDate&endDate` → 202 `{requestId}`; `GET .../on-demand/{id}` → `{status, downloadPath?}` | 33 dias | Pedir, verificar, ler o arquivo quando pronto |
| Settlements | `GET .../settlements?beginPaymentDate&endPaymentDate` | trimestre (nosso) | Repasses com tipo, status, data e conta mascarada |
| Anticipations | `GET .../anticipations?beginCalculationDate&endCalculationDate` (o par de pagamento responde 400) | trimestre | Antecipações (D+1/D+7) quando a loja tem plano |

Roteiro do ensaio (Integrações > conexão iFood > aba **Financeiro**):
1. Período "7 dias" → bloco Vendas com totais e a tabela; "Exportar CSV" baixa o arquivo.
2. Período "30 dias" → a tela avisa o recorte de vendas para 8 dias (o analista pergunta isso).
3. Eventos: conferir as datas esperadas de repasse e o líquido com impacto.
4. Conciliação: competência do mês com arquivo (no sandbox, 2025-08) → resumo + "Baixar CSV do iFood".
5. Sob demanda: "Pedir conciliação do período" → requestId → "Verificar".
6. Repasses/antecipações: no sandbox vêm vazios (é o esperado; a tela diz "nenhum").

## 4c. Webhook (opcional — o polling continua sendo a fonte)

Estado em 22/08 (pacote W2 auditoria, P1-3/P1-4/P2-6/P2-7/W7). A doc do
parceiro é clara: webhook é **at-least-once, fora de ordem, com dedupe por
`id`**; o **polling continua rodando como fonte/fallback**; resposta **202 em
≤ 2 s** e processamento assíncrono; KEEPALIVE a cada 30 s; **uma URL HTTPS
por app**. O nosso lado agora segue isso à risca:

| Item | Como está |
| --- | --- |
| URL a cadastrar no Portal | **`POST https://<host>/api/webhooks/providers/ifood`** (única por app; a conexão dona é resolvida pelo `merchantId` do corpo). A forma antiga `…/ifood/:publicId` continua por compatibilidade, mas **não cadastre mais** — o Portal aceita uma URL só. |
| Assinatura | `X-IFood-Signature` = HMAC-SHA256(corpo cru, clientSecret) em hex (base64 também aceito), tempo constante. O clientSecret é por conexão (selado): na URL única a assinatura é conferida contra cada conexão viva daquele merchant (normalmente 1; 2+ só se o mesmo merchant estiver cadastrado duas vezes — a que fecha vence). |
| Merchant sem conexão | Na URL única o iFood entrega eventos de **todos** os merchants do app. Evento de merchant sem conexão ACTIVE/DEGRADED responde **202 e é descartado com log** (`Evento … do merchant … descartado`) — 401 faria o parceiro reentregar e derrubaria o ACK ratio do app inteiro. Cadastre a loja e o polling traz o que ficou. |
| IPs de origem | `IFOOD_WEBHOOK_ALLOWED_IPS` (default: `34.202.11.230,34.228.183.194,44.207.41.97,44.208.105.236,54.85.55.192` — podem mudar). Conferido contra `req.ip` **antes** do HMAC; fora da lista = 401 sem detalhe, log só com o IP. **String vazia desliga.** Exige `TRUST_PROXY` correto para o proxy da frente (Railway), senão todo webhook chega com o IP do proxy e é recusado — se isso acontecer, o sintoma é 401 em massa com `origem <ip-do-proxy> fora da allowlist` no log; ajuste `TRUST_PROXY` ou esvazie a lista. |
| 202 imediato | A rota autentica e grava o **recibo durável** (`IntegrationWebhookReceipt` com `payload` + `headers` do allowlist) numa transação curta, dentro de `IFOOD_WEBHOOK_ACK_BUDGET_MS` (2,5 s) — e responde 202. O GET do detalhe no parceiro e a materialização correm **depois**, no processador `processWebhookReceipts` (tick de 1 s do scheduler de integração, com lease). Estourar o orçamento ou falhar o claim = 503 (reentrega). |
| Crash | Recibo `PROCESSING` com payload sobrevive a restart: o próximo tick (ou o próximo processo) o reivindica quando o lease vence. Redelivery de evento já durável responde 202 (dedupe por `providerEventId` + hash do corpo). |
| 404 no detalhe (W7) | Não fecha mais `PROCESSED` vazio. O processador reagenda em 1 s, 2 s, 4 s; persistindo, o recibo fica `FAILED` com `IFOOD_ORDER_DETAIL_UNAVAILABLE` e o **polling** (que não confirma o evento até ler o detalhe) resolve. Uma redelivery do parceiro reabre o recibo. |
| KEEPALIVE | Após o HMAC, `code`/`fullCode` = `KEEPALIVE` responde **202 `{ "merchantIds": [...] }`** sem claim/transação. Na URL única sem `merchantId` no corpo, a lista são os merchants de toda conexão viva cuja assinatura fecha (= a credencial do app). |
| Flags | `IFOOD_WEBHOOK_ENABLED=true` (além de `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED`). Rota fechada responde 404. |
| Recibos | `Integrações > iFood > Saúde` lista os recibos (`source: PARTNER` = veio da URL pública). `payload`/`headers` são limpos quando o recibo fecha (PROCESSED/FAILED) — a linha de longa vida continua minimizada. |

Ensaio local sem o Portal (assina com o clientSecret da conexão):

```powershell
$body = '{"id":"evt-1","code":"KEEPALIVE","fullCode":"KEEPALIVE"}'
$sig = [BitConverter]::ToString((New-Object System.Security.Cryptography.HMACSHA256 ([Text.Encoding]::UTF8.GetBytes($clientSecret))).ComputeHash([Text.Encoding]::UTF8.GetBytes($body))).Replace('-','').ToLower()
Invoke-WebRequest -Method POST -Uri http://localhost:3333/api/webhooks/providers/ifood -ContentType application/json -Headers @{ 'X-IFood-Signature' = $sig } -Body $body
```

Com `IFOOD_WEBHOOK_ALLOWED_IPS` no default o ensaio local responde 401
(origem `::1`/`127.0.0.1` fora da lista): esvazie a variável no ambiente do
ensaio. Ainda **A PROVAR** com tráfego real do parceiro: formato exato do
header de assinatura (hex vs base64) e o corpo do KEEPALIVE (se traz
`merchantId`) — as duas formas são aceitas.

## 5. Depois de aprovado

1. Portal: criar o **app de produção** (Centralizado/SaaS; módulos Order,
   Catalog, Merchant, Review, Shipping, Analytics; visibilidade Privado até a
   primeira loja real).
2. Código: PR que remove `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED` de
   `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` (`services/api/src/config/release-capabilities.ts`)
   anexando o relatório da homologação em `docs/releases/int01-certification-<data>.md`.
   Release com convergência da frota (10 serviços) e re-tag do watchdog.
3. Railway (API `intelligent-charm`): `IFOOD_ENABLED=true`,
   `INTEGRATION_WRITES_ENABLED=true`, `INTEGRATION_SYNC_ENABLED=true`; webhook
   opcional (`IFOOD_WEBHOOK_ENABLED=true` + URL única
   `https://<host>/api/webhooks/providers/ifood` cadastrada no Portal +
   `TRUST_PROXY` correto para a allowlist `IFOOD_WEBHOOK_ALLOWED_IPS` — ver §4c).
   O polling continua ligado com ou sem webhook.
4. Conexão de produção: credenciais do app de produção seladas pela UI
   (step-up), `merchantId` da loja real, comissão do contrato, catálogo
   publicado, autoridade ORDER.
5. Permissões: Meus Apps > Permissões > loja por CNPJ → lojista aprova no
   Portal do Parceiro → novo token (propaga em até 10 min).
6. Widget (chat/notificações): URL gerada no Portal → `config.widgetUrl` (https).
7. Janela de estabilidade de 30 dias com as métricas de uso indevido
   observadas (ver §2) antes de qualquer segundo marketplace.

## 6. Riscos conhecidos e honestos (ainda abertos em 22/08)

- **Financial** (22/08): as 6 APIs estão construídas e provadas no sandbox; o
  que falta é a parte do dono (formulário + CNPJ + reunião). Liquidações e
  antecipações só foram vistas VAZIAS no sandbox — o shape dos itens vem da
  doc (`closingItems`) e é tolerante, mas nunca foi lido com dados.
  - **Corrigido em 03/09/2026**: o parser lia só `amount`/`paymentDate` (os
    nomes da doc de *Settlement*), então numa loja com plano de antecipação
    contratado a tabela "Antecipações" mostrava Valor "—", Pagamento "—" e
    nunca a TAXA. A doc "API Antecipation" publica
    `anticipatedPaymentAmount`, `anticipatedPaymentDate`,
    `originalPaymentAmount`, `originalPaymentDate`, `feeAmount` e
    `feePercentage` dentro de `closingItems`, e a janela de apuração
    (`startDateCalculation`/`endDateCalculation`) — lida agora nos dois níveis
    (settlement e item), porque lê-la só no item era o defeito anterior.
    Todos com os nomes de Settlement no fallback (é o mesmo envelope). Campo
    ausente sai **ilegível** (`null` → "—" na tela), nunca zero. Continua
    valendo o aviso acima: nenhum item de antecipação foi lido com dados
    reais; a prova é a doc, não a sonda.
  - **Conciliação separa os dois repasses** (mesma tabela): o relatório traz um
    `split` com repasse normal e repasse antecipado somados **à parte**, com a
    TAXA total da antecipação visível, e confere os três números de cada
    antecipação (`original - taxa = antecipado`). Linha que não fecha aparece
    nomeada, com a diferença, e o painel mostra o aviso em vermelho: ou o
    parceiro publicou número errado, ou lemos campo errado, e nos dois casos é
    dinheiro do dono.
- **Catalog** (22/08): limites do parceiro conferidos antes do PUT, recusa
  classificada, `PATCH /items/price` por comando e reflexo ≤2 s do 86 estão
  FEITOS; o corpo do PATCH de preço segue a doc e só será provado na primeira
  execução real contra o sandbox.
- **Merchant** (22/08): `GET /merchants` e `GET /merchants/{id}` estão na tela
  (bloco "Cadastro no iFood"); shapes da doc, confirmados só na primeira
  abertura da tela contra o sandbox.
- Webhook (22/08, §4c): 202 imediato com recibo durável, URL única por app,
  allowlist de IPs e KEEPALIVE com `{merchantIds}` estão FEITOS e provados
  em spec (unitário + Postgres real); **nunca receberam tráfego real do
  parceiro** (exige URL pública HTTPS). Formato do header de assinatura e
  corpo do KEEPALIVE seguem A PROVAR. Usar **polling** na homologação; ligar
  o webhook em produção só com o polling mantido como fonte.
- **Auditoria adversarial de 22/08** (2 auditores, critério por critério; 3
  bloqueantes, 11 P1, ~20 P2 — todos corrigidos nos PRs #82–#84, `main
  136957be`): métricas de uso indevido + alerta `CHANNEL_API_MISUSE` + card na
  aba Saúde; piso de polling 30 s medido no instante do GET; leituras por
  pedido ≤10 (status de pedido vinculado sem GET); `extraInfo` (obs. do
  pedido) lido e impresso; SLA de 8 min pelo `createdAt` do iFood; Totem nasce
  confirmado; CAN cancela a conta sem pagamento e devolve estoque só antes do
  preparo; "cancelamento solicitado" + Reabrir quando o iFood recusa;
  cancelamento pedido pelo cliente com aceitar/negar; disputas pelas
  alternativas do evento com som; "Saiu para entrega" no detalhe; base da
  comissão = sacola; header financeiro barrado em produção; conciliação sob
  demanda persistida com polling; Review com política/prazo/edição. O que
  segue **A PROVAR com tráfego real** está listado nos itens acima.
- Evidências no REJECT da disputa: o DTO não expõe `evidences` (não
  inventado). Recusa de rascunho (`reject`) não guarda estado para reabrir.
- `billing.feeAmount` no **Financial Events**: **A CONFIRMAR na sessão**. A doc
  pública define no `billing` apenas `baseValue` e `feePercentage`, e o valor
  em reais da comissão já vem em `amount.value` (com sinal, do parceiro) — que
  é o que esta casa usa. Nada aqui recalcula comissão a partir do percentual,
  então **não há divergência de arredondamento** a corrigir; o campo não foi
  inventado no shape saneado. Se a resposta real trouxer `billing.feeAmount`,
  ele entra com sonda.
- `goingToDestination` (logística reversa) respondeu 202 na sonda de 31/07 mas
  não está na doc (os passos documentados são goingToOrigin/arrivedAtOrigin/
  dispatch/arrivedAtDestination). Só importa para a homologação Logistics.
  **Atualizado em 29/08:** `goingToOrigin` e `arrivedAtOrigin` — os dois degraus
  que faltavam — agora existem no enum, no adapter e no reporter (migration
  `logistica_reversa_ate_a_origem`). `arrivedAtOrigin` sai automático do
  `assignedAt`; `goingToOrigin` **não tem gatilho** porque a frota própria não
  tem essa perna, e é emitido à mão na sessão. Procedimento, justificativa e o
  que segue A PROVAR: `docs/homologacao-ifood.md` §6.
