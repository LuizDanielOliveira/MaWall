# Homologação iFood — runbook para passar de primeira

> Atualização de 21/10/2026: [Merchant, Review e Catalog — entrega de código e limites de homologação](releases/ifood-modulos-entrega-2026-10-21.md).

> Escrito em 22/08/2026 a partir da doc oficial (developer.ifood.com.br, lida
> por trechos indexados — o portal bloqueia fetch direto) e de uma auditoria
> de 6 dimensões do código no HEAD `ff20c0ef`. Tudo que está aqui como "nosso
> comportamento" foi lido no código ou provado no sandbox; o que ainda não foi
> provado está marcado como **A PROVAR**.
>
> **Documento irmão (29/08):** `docs/homologacao-ifood.md` é o dossiê **módulo a
> módulo** — o que cada homologação cobra, a âncora real no código
> (arquivo:linha), o que é do dono e as evidências a guardar. Este runbook
> responde _como passar_ (o passo a passo do dia); o dossiê responde _o que
> existe e onde_. Os dois não se repetem de propósito.

## 0-bis. O QUE A CONTA PROFISSIONAL TEM EM 09/09/2026

> Escrito lendo as telas do Portal com a conta Profissional (CNPJ do MaWall)
> recem-criada. **A primeira versao deste bloco, escrita minutos antes, estava
> errada**: afirmava que nao havia credencial nenhuma na conta e que existia um
> impasse entre "credencial so depois da homologacao" e "homologacao exige
> integracao pronta". O impasse NAO existe, e a causa do erro foi ler a aba
> Credenciais de um app recem-criado sem olhar a LISTA de aplicativos.

**A conta ja nasce com dois aplicativos de teste**, provisionados pelo iFood:

| App                                  | Tipo         | Categoria | Credenciais                                                 | Modulos           |
| ------------------------------------ | ------------ | --------- | ----------------------------------------------------------- | ----------------- |
| `MAWALL TECNOLOGIA LTDA - Teste (C)` | Centralizado | TEST      | **`clientId` e `clientSecret` visiveis na aba Credenciais** | TODOS, e travados |
| `MAWALL TECNOLOGIA LTDA - Teste (D)` | Distribuido  | TEST      | idem                                                        | idem              |

A descricao deles diz o contrato: _"Aplicativo exclusivo para testes com
permissao na sua loja de teste. Nao e possivel alterar modulos nem solicitar
acesso a outros merchants."_ Os checkboxes de modulo aparecem marcados e
desabilitados.

**CONSEQUENCIA PRATICA: o ensaio do §4 nao depende de homologacao nem de
chamado.** A credencial de sandbox e a do app **Teste (C)** — Centralizado, que
e o tipo que este codigo fala (`grantType: 'client_credentials'`,
`ifood.adapter.ts:6560`). Os nove cenarios de ensaio podem rodar hoje.

**O app proprio (`MaWall PDV — Homologação`, criado em 09/09) e outra coisa:** e
o que sera homologado para valer, e a aba Credenciais dele diz _"Esse aplicativo
possui o modulo de pedidos habilitado. Esse modulo requer a homologacao do
aplicativo para somente depois disponibilizar as credenciais"_. O card manda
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

| Modulo                    | Veredito    | Ancora                                                                                                                                                                                                                                                                                                |
| ------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order                     | obrigatorio | as 5 etapas batem em `/order/v1.0` (`ifood.adapter.ts:3341`, `:4624`, `:4701`, `:5977`)                                                                                                                                                                                                               |
| Events                    | obrigatorio | a etapa 1 **e** o polling (`ifood.adapter.ts:757-758`, header em `:3384`)                                                                                                                                                                                                                             |
| Merchant                  | obrigatorio | o poller so le conexao `ACTIVE`/`DEGRADED` (`integration-sync.service.ts:576-583`); o unico caminho para sair de `DRAFT` e `test()` (`integration-connections.service.ts:601`), que faz `GET /merchant/v1.0/merchants` (`ifood.adapter.ts:1986-1991`). Sem o escopo, 403 e a conexao nunca fica viva. |
| Catalog, Review, Shipping | fora        | usados pelo produto, nenhum no caminho do wizard                                                                                                                                                                                                                                                      |
| Analytics                 | fora        | **zero chamadas no repositorio**; as duas mencoes no adapter (`:1292`, `:6588`) sao comentario sobre TTL de token                                                                                                                                                                                     |

**A tabela do §2 tem oito passos e envelheceu**: o wizard anunciado hoje tem
cinco, nao ha passo "Concluir", e "Validar pedidos" nao existia la.

## 0. Decisão de escopo (dono)

| Módulo                     | Processo oficial                                                                                                                                                                                                                                   | Aplica-se a nós?                                                                                                   | Ordem sugerida                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| **Order** (+ Events)       | Wizard self-service no Portal (Homologação > Nova homologação), 5 etapas (§2), relatório na hora, **1 tentativa por app a cada 4 h**, depois análise final de especialistas. (Portal antigo: chamado + sessão de ~45 min, 15 dias por reprovação.) | **Sim — é o que libera produção.**                                                                                 | 1º                                     |
| **Catalog**                | Chamado + reunião com analista; demonstra pela UI final (curl isolado cancela a reunião); 15 dias por reprovação.                                                                                                                                  | Sim (publicamos cardápio).                                                                                         | 2º                                     |
| **Merchant**               | Chamado + checklist de endpoints (merchants, status, interruptions, opening-hours).                                                                                                                                                                | Sim (painel "Loja no iFood").                                                                                      | 2º (pode ir junto do Catalog)          |
| **Financial**              | Chamado + formulário + reunião; exige TODAS as APIs (Sales, Financial Events, Reconciliation, On-Demand, Settlement, Anticipation); integração parcial = rejeição.                                                                                 | Sim — **as 6 APIs construídas e provadas no sandbox em 22/08** (aba "Financeiro" da conexão; ver §4b).             | 3º — chamado + reunião                 |
| **Review**                 | Chamado + checklist; precisa de avaliações recentes 2–3 dias antes.                                                                                                                                                                                | Sim (já respondemos avaliações).                                                                                   | 3º                                     |
| **Logistics**              | Chamado + sessão; critérios para **integradora logística que entrega em nome do lojista** (excludeHeartbeat, assignDriver > goingToOrigin > arrivedAtOrigin > dispatch > arrivedAtDestination, verifyDeliveryCode).                                | **Provavelmente não.** Loja com entrega própria fecha o ciclo pelo Order (`dispatch` com `deliveredBy: MERCHANT`). | Só se um dia formos operador logístico |
| **Shipping** (Sob Demanda) | Processo padrão por chamado.                                                                                                                                                                                                                       | Opcional (diferencial já construído).                                                                              | Depois do Order                        |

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
- [ ] `autoAcceptOrders` **ligado** na conexão durante o wizard de 5 etapas
      (recomendação de 11/09; a decisão é do dono) e **desligado logo depois
      do relatório**. Caminho: Integrações > iFood > aba Loja > "Aceite
      automático", com segundo fator. Até 10/09 este item mandava desligar por
      causa da corrida com o roteiro "status alterado no Gestor de Pedidos";
      esse roteiro não existe no wizard atual, e a corrida já é absorvida (o
      409 vira REJECTED e o CFM reconcilia). Com aceite à mão o Confirmado
      zerou em 11/09 (§2-bis), e o troubleshooting da doc do iFood recomenda
      a confirmação automática para o erro 902. Condições: - **Decidir agora** (o grupo da Central de Pedidos onde o pedido espera
      aceite; até o redesenho da #246, de 12/09, a tela chamava de
      "Aguardando") sem pedido esperando aceite antes de ligar: a varredura
      confirma DRAFT de até 1 h. - Anotar a hora: a troca do interruptor não é auditada. - Alguém olhando Decidir agora para aceitar à mão o que parar mais de
      60 s. - Com aceite automático, a Etapa 3 usa "Cancelar no iFood" (recusar
      exige pedido ainda esperando aceite, em Decidir agora).
- [ ] Autoridade ORDER também com `ownsKitchenTickets`: sem ela o KDS não
      recebe comanda.
- [ ] Modo do pronto da filial anotado (Configurações > Produção,
      `readyAuthority`, desde 15/11/2026): `KITCHEN_SCREEN` ("Tenho tela na
      cozinha", o padrão: o pronto sai do KDS) ou `TIME_CONFIRM` ("Não tenho
      tela na cozinha": o tempo avisa e alguém confirma o pronto na Tela de
      Tudo). Nos dois, nada sai ao iFood antes do toque de alguém. No
      `TIME_CONFIRM`, com entregador do iFood, o **Confirmar pronto** já chama
      o entregador (readyToPickup na mesma gravação, `requestedBy
      pronto-confirmado`); com motoboy da loja, o iFood só é avisado na saída.
- [ ] Código de cancelamento com cota: no `ProviderCommandJournal`, contar
      `REQUEST_CANCELLATION` não `ABANDONED` das últimas 12 h por
      `payload->>'code'` e escolher um código com 3 usos ou menos (teto do
      iFood: 5 por código em 12 h). Em 11/09 às 18:30 só o 501 tinha uso (1).
- [ ] Nenhum comando `PENDING`/`IN_FLIGHT` parado na conexão: o escoamento
      pega 20 por vez, em ordem de chegada, e catálogo parado passa na frente
      do confirm e do dispatch. Em 11/09 às 18:30: zero.
- [ ] Painel de prontidão (`/api/integrations/readiness`): `connection_active`,
      `polling_recent`, `orders_awaiting_reprocess`, `products_unmapped`,
      `cancellation_reasons`, `disputes_pending` todos READY.
- [ ] Impressora/PDF da comanda configurada (o analista pede para ver a comanda).
- [ ] Posto à prova de pausa (11/09). Janela A: só o Portal, com o modal da
      homologação aberto, sem F5 e sem suspensão da máquina. Janela B: o
      sistema logado como Proprietário, com abas **Central de Pedidos >
      Decidir agora** (som ligado), detalhe do pedido, **Integrações > iFood >
      Atividade > Comandos enviados** e o KDS só para olhar. A aba **Saúde**
      não vai como evidência: o alerta de uso indevido dura 24 h e a caixa
      vermelha aparece na captura. Se der, duas pessoas: uma no Portal e nas
      capturas, outra no sistema.
- [ ] Planilha de bordo, uma linha por ação: etapa, número e ID do pedido
      nomeado pelo Portal, hora, clique, linha do diário, captura. O sistema
      não guarda qual etapa usou qual pedido.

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

## 2. O wizard de 5 etapas: o que fazer em cada uma

> **Reescrito em 11/09/2026**, depois da tentativa reprovada (§2-bis). A tabela
> antiga tinha oito passos, mandava fechar o passe com "Entregue ao salão" e
> despachar pela Central de Rotas; as duas coisas travaram pedido de verdade.
> Contrato conferido na doc oficial (developer.ifood.com.br, módulo Order,
> página "Endpoints"), lida em 11/09.

| Etapa                   | Critério oficial                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Clique no sistema                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Evidência (captura)                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Testar conectividade | Polling a cada 30 s com `x-polling-merchants`; ack de todos os eventos logo após persistir; 204 = vazio.                                                                                                                                                                                                                                                                                                                                                                                    | Nenhum. Se o Portal disser "Erro ao tentar validar presença do aplicativo", esperar ~35 s e clicar de novo, sem mexer no sistema.                                                                                                                                                                                                                                                                                                                                                                                                                       | Integrações > iFood > aba **Loja** (conectado) e **Atividade > Resumo** (leituras a cada ~32 s). Nunca "Eventos recebidos": lista recibo de webhook e fica vazia com polling. |
| 2. Receber e confirmar  | Confirmar em até **8 min do `createdAt`**, DELIVERY e TAKEOUT, imediato e agendado. `POST /order/v1.0/orders/{id}/confirm`, 202 assíncrono; o CFM volta pelo polling.                                                                                                                                                                                                                                                                                                                       | Com o **aceite automático ligado** (§1), nenhum: o pedido sai do grupo **Decidir agora** da Central de Pedidos em ~40 s. Pedido parado mais de 60 s: detalhe do pedido > **Aceitar pedido** (a chave do comando é a mesma, não duplica). O cartão da lista mostra o cronômetro "Aceitar em …"; o painel de detalhe do pedido diz "Chegou do iFood. Aceitar confirma no aplicativo e abre a comanda." e traz o botão **Aceitar pedido**. Não existe aba "Aguardando": "Aguardando aceite" é o resumo do cartão da conexão em Integrações, não esta tela. | Pedido na Central com os itens; comanda no KDS (sem tocar); **Comandos enviados** com `ACCEPT_ORDER SUCCEEDED`.                                                               |
| 3. Cancelar pedidos     | `GET cancellationReasons` ao vivo (lista fixa reprova) → `POST requestCancellation` com corpo **`{"reason": "<motivo>", "cancellationCode": "<código>"}`** (a página "Endpoints" da doc mostra só `reason` e está INCOMPLETA: sem `cancellationCode` a API responde 400 `Field 'cancellationCode' is required`, medido em 11/09/2026 por volta das 23:00, horário local; o Portal carimba a rodada como 12/09 porque grava em UTC) → CANCELLED ou CANCELLATION_REQUEST_FAILED pelo polling. | Só no pedido **nomeado pelo Portal**. Já aceito: detalhe > **Cancelar no iFood**. Ainda esperando aceite (Decidir agora): detalhe > **Recusar**. Esperar a lista carregar e escolher o código com cota (§1).                                                                                                                                                                                                                                                                                                                                            | Lista de motivos aberta; `REQUEST_CANCELLATION SUCCEEDED`; pedido com o selo "Cancelado pelo iFood".                                                                          |
| 4. Despachar pedidos    | Entrega própria: `POST /order/v1.0/orders/{id}/dispatch` com corpo **`{"deliveredBy": "MERCHANT"}`**. Entrega do iFood nunca recebe nosso dispatch. `readyToPickup` é obrigatório só em TAKEOUT e DINE_IN.                                                                                                                                                                                                                                                                                  | Reler o pedido nomeado (a etapa já trocou de pedido sozinha). **Confirme o pronto antes de Saiu para entrega** (revisto em 15/11/2026): com tela na cozinha, **Marcar pronto** no KDS; no modo "Não tenho tela na cozinha", **Confirmar pronto** no cartão da Tela de Tudo. O servidor recusa despacho de pedido em preparo (`CHANNEL_DISPATCH_NOT_READY`, desde 14/11) e o relógio nunca marca pronto sozinho. Depois, detalhe > **Saiu para entrega**. Nunca **Entregue ao salão**, nunca **Avisar o iFood** em entrega própria (o servidor responde `CHANNEL_READY_OWN_FLEET`), nunca Central de Rotas. Na cozinha o pedido de canal **para em PRONTO**: o KDS mostra a faixa "Pronto · aguardando despacho" e o servidor recusa a entrega pelo passe com `KITCHEN_DELIVER_CHANNEL_ORDER` — foi esse toque que escondeu o despacho dos pedidos 6374, 6230 e 7936 em 11/09.                                                            | `DISPATCH_ORDER SUCCEEDED`; vínculo DISPATCHED na leitura seguinte.                                                                                                           |
| 5. Validar pedidos      | O iFood conclui sozinho (evento CON) depois do dispatch.                                                                                                                                                                                                                                                                                                                                                                                                                                    | Nenhum: só observar. Nunca "Confirmar entrega" com código.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Detalhe do pedido com a linha do tempo do CON; **Comandos enviados**.                                                                                                         |
| Relatório               | Aprovado → análise final de especialistas. Reprovado → nova tentativa **4 h** depois.                                                                                                                                                                                                                                                                                                                                                                                                       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Guardar em `docs/releases/` e anotar qual pedido cada cenário avaliou (botão "Visualizar").                                                                                   |

### 2-bis. A tentativa de 11/09/2026: 30/60, e por quê

Relatório: **Confirmado, Cancelado e Despachado Imediato zerados**; os outros
cenários passaram. O Portal avisou "6 pedido(s) descartado(s) devido à
retomada da homologação após pausa". O que o banco da homologação mostra
(horário local):

- **A pausa custou os dois primeiros lotes.** Os 6 descartados eram os lotes A
  e B, que tinham as confirmações em ~40 s e o nosso cancelamento aceito pelo
  iFood (pedido 1173, código 501, 17:12:13). O polling não parou: 246
  leituras, maior intervalo 33 s, 0 falhas. A pausa foi no fluxo do Portal.
- **Depois da retomada, a confirmação dependeu de clique humano.** O lote C
  (17:17) só foi aceito às 17:25, colado no prazo de 8 min.
- **Duas divergências reais de contrato**, corrigidas no adapter em 11/09: o
  `dispatch` ia com corpo `{}` (a doc manda `{"deliveredBy": "MERCHANT"}`), e o
  `requestCancellation` mandava a descrição em `reason` mais um
  `cancellationCode` fora do contrato (a doc manda `{"reason": "501"}`, o
  código). O sandbox aceitava as duas formas; o avaliador não é obrigado a
  aceitar.
- **O passe travou um despacho.** "Entregue ao salão" no pedido 6374 gravou
  DELIVERED, a tela escondeu "Saiu para entrega" e o Portal trocou o pedido da
  etapa (o 2953, despachado pela tela às 17:28:00, `DISPATCH_ORDER SUCCEEDED`).
  Conserto no PR do passe: pedido de canal para em PRONTO, com as ações do
  canal ainda disponíveis.
- O iFood cancelou sozinho os pedidos que sobraram às 17:36.
- **Não se sabe** qual pedido cada cenário avaliou depois da retomada, nem por
  que o 2953 não contou no Despachado Imediato. A resposta está no
  "Visualizar" da tentativa; conferir antes da próxima.

**Regras que saem disso para a próxima tentativa:**

1. Janela do Portal só com o modal da homologação: nunca fechar, recarregar,
   voltar ou deixar o computador dormir. Toda pausa descarta o que veio antes.
2. Aceite automático ligado durante o wizard (§1). Etapa sem pedido parado.
3. Em cada etapa, reler o pedido nomeado e agir só nele (e só em pedidos
   nascidos depois da última retomada).
4. Pedido de canal nunca passa por "Entregue ao salão": no KDS, só até
   **Marcar pronto**.
5. Nada de merge, redeploy, troca de variável, "Sincronizar agora" ou "Replay
   completo" da abertura do Portal até o relatório.

### 2-ter. A tentativa de 12/09/2026 (noite de 11/09, hora local): 50/60, e por quê

Relatório do Portal (transcrito em
`docs/releases/rel-00-ifood-homologacao-2026-09-12.json`): **REJECTED, 50 de 60
(83%)**. Cinco cenários completos com nota cheia — Pedido Confirmado, Despachado
Imediato, Despachado Agendado, heartbeat no Firefly e eventos no Firefly Audit.
As regras 1–5 acima funcionaram: nenhum pedido descartado, nenhuma pausa, os
dois despachos com `{"deliveredBy": "MERCHANT"}` aceitos.

O único cenário zerado foi **Pedido Cancelado (0/10)**, com a mensagem _"Erro ao
recuperar logs da aplicação. Verifique se a API de logs está acessível."_

- **O que está provado (com a correção de 17/09 à noite).** A rodada correu
  com o adapter de 11/09 (PR #243, mesclado às 20:25), que mandava
  `{"reason": "<código>"}` porque é o que a página "Endpoints" da doc mostra. A API respondeu, palavra por palavra:
  `HTTP 400 "Invalid cancellation request: Field 'cancellationCode' is
required"`. Sem 202 não existe pedido de cancelamento do nosso lado — e é
  isso que o avaliador não achou nos logs. Conserto no PR #245 (`d97187c1`,
  mesclado às 23:39 de 11/09): o corpo volta a levar
  `{"reason": "<motivo>", "cancellationCode": "<código>"}` e o spec trava o
  formato (com o adapter de 11/09 o teste reprova).
  **Correção de 17/09:** o 400 era defeito real e foi consertado, mas não foi
  o que o avaliador reprovou. A rodada de 17/09, com o corpo certo e 202,
  recebeu a mesma frase: ela é erro na recuperação dos logs, não veredito
  sobre a requisição. Ver §2-quater.
- **O que NÃO estava provado em 17/09 de manhã (e ficou provado à noite, ver
  §2-quater).** Que a mensagem do Portal seja só consequência do 400. Se, com o corpo correto, o Portal repetir "Erro ao recuperar logs da
  aplicação" enquanto **Comandos enviados** mostrar `REQUEST_CANCELLATION
SUCCEEDED` e o evento CANCELLED chegar pelo polling, a falha é da API de logs
  do Portal e vira chamado ao suporte do iFood, não código.
- A análise automática do Portal (Toqan) cita `/order/{orderId}/statuses/cancellation`;
  o módulo Order v1.0 que esta casa usa expõe `POST
/order/v1.0/orders/{id}/requestCancellation`, e foi esse que recebeu 202 no
  sandbox (pedido 1173, 11/09 17:12). O contrato vigente é o do adapter.

**Estado do ambiente de homologação lido em 17/09/2026** (de fora, sem
credencial):

- Web: `https://web-homologacao-homologacao-1d60.up.railway.app`. A API
  **não tem domínio público de propósito**: o web faz proxy de `/api` e
  `/realtime` para `api-homologacao.railway.internal` (README do
  `api-homologacao`, passo 7). Então `https://<web>/api/health` é o jeito de
  falar com a API de fora.
- `/version.json` do web: commit `4a38744e` (merge do #253, 14/09), que
  **contém** `d97187c1`. O commit da API não é legível de fora
  (`/api/health/version` exige `METRICS_TOKEN`); confere-se no painel,
  serviço `api-homologacao` › Deployments, cartão ACTIVE.
- `/api/health/ready`: banco conectado, jobs em `mode=queue`, `role=all`,
  produtor `up`. O canal de alerta aparece `down` por falta das chaves VAPID;
  isso é aviso push do painel, não entra no wizard.
- O painel mostra `node@22.23.1` nos serviços de homologação; o contrato do
  repositório pede `22.23.2` (release de segurança do Node adotado em 14/09,
  `ba8039bf`). Corrigir `RAILPACK_NODE_VERSION` **antes** de abrir o wizard e
  esperar "Deployment successful", nunca durante (regra 5).

**Regra 6, que sai desta rodada:** antes de abrir o wizard, confirmar na
Railway (serviço `api-homologacao` > Deployments) que o commit em produção é
`d97187c1` ou posterior. Uma rodada com o adapter de 11/09 zera o cancelamento
de novo, e o intervalo entre tentativas é de 4 h.

### 2-quater. A tentativa de 17/09/2026 (22:45, hora local): 50/60 de novo, e o que isso prova

Relatório transcrito em `docs/releases/rel-00-ifood-homologacao-2026-09-17.json`,
junto com os logs do próprio Portal. Ambiente: `a5355b24`, Node 22.23.2, aceite
automático ligado, uma conexão. As regras 1–6 foram cumpridas; nenhum pedido
descartado.

Resultado: **REJECTED, 50/60**, os mesmos cinco cenários com nota cheia e
**Pedido Cancelado 0/10** com a mesma frase de 12/09: _"Erro ao recuperar logs
da aplicação. Verifique se a API de logs está acessível."_

Desta vez o nosso lado está provado três vezes, para o pedido nomeado na Etapa 3
(`8c39aa57…`, local 8554):

- Diário da casa: `REQUEST_CANCELLATION SUCCEEDED` às 22:47.
- **Logs da API › HTTP Requests do Portal** (app de teste): `GET
…/cancellationReasons` 200 (22:47:40, :53, :54) e `POST …/requestCancellation`
  **202** (22:47:56); polling 200 e acknowledgment 202 às 22:48:00.
- **Logs da API › Eventos do Portal**: `CANCELLED` do mesmo pedido às 22:48:00,
  `DELIVERED` via POLLING, erro `null`.

Os dois critérios da etapa ("cancela pedidos corretamente" e "consulta os
motivos de cancelamento") estão nos registros do iFood. A mensagem do avaliador
foi idêntica com um corpo errado (400, em 12/09) e com o corpo certo (202, em
17/09): um veredito que não muda quando a entrada muda não está medindo a
entrada. **Não há correção de código para este cenário.** A falha está na
recuperação de logs que o avaliador faz, do lado do Portal.

Hipótese a confirmar com o suporte: o avaliador do cancelamento lê os logs do
app **homologado** (`mawall-pdv-homologao`, que não faz chamada nenhuma) em vez
do app de **teste** (`mawall-tecnologia-ltda-teste-c`, onde estão todas as
chamadas); confirmação e despacho passam porque são avaliados pelo estado do
pedido. Chamado **33516836** aberto pelo dono em 16/09 às 23:06 (hora local; Portal ›
Suporte, tipo Homologação) com o relatório, os dois logs e o diário.

**O que a pesquisa de 17/09 (docs oficiais, fóruns, código de outros
integradores; ver `pesquisaDe2026-09-17` no JSON) acrescenta:**

- A doc oficial manda homologar **com as credenciais de teste** e criar o app
  de produção **só depois** da homologação. Rodar com o app de teste é o
  desenho do Portal, não um erro nosso.
- Outro integrador público reprovou o mesmo cenário com veredito de conteúdo
  ("logs de cancelamento não foram registrados corretamente"). O avaliador
  sabe ler os logs e julgar; nas nossas duas rodadas ele parou antes disso.
- "Consulta os motivos de cancelamento" é o único critério dos seis cenários
  que só se prova por log de requisição HTTP. Por isso só ele cai.
- As recomendações automáticas (Toqan) apontam para a API POS v3 legada
  (`/statuses/cancellation`, códigos com nome). O módulo Order v1.0 usa
  `requestCancellation` e códigos numéricos. **Não seguir.**
- Antes de qualquer rodada nova: o **segredo novo** do app de teste (gerado em
  17/09) tem de estar na conexão, senão o polling cai em 401 e os seis
  cenários zeram. E, depois do `REQUEST_CANCELLATION SUCCEEDED`, esperar o
  selo "Cancelado pelo iFood" antes de validar a Etapa 3.

**Regra 7:** enquanto o suporte não responder, **não abrir nova homologação**.
Cada rodada reprovada por esse motivo só repete o mesmo relatório. Guardar de
cada rodada, além do "Visualizar": Logs da API › HTTP Requests e › Eventos do
intervalo do wizard, filtrados pelo pedido nomeado.

### 2-quinquies. A rodada de 22/09/2026: CONCLUDED, 60/60 — e o que ela não prova

| Item         | Valor                                                                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resultado    | **CONCLUDED, 60/60** — os seis cenários com 10/10 (Pedido confirmado, Pedido cancelado, Despachado imediato, Despachado agendado, Heartbeat no Firefly, Eventos no Firefly Audit) |
| Protocolo    | POLLING                                                                                                                                                                           |
| App de teste | `mawall-tecnologia-ltda-teste-c` (relatório do Portal para `mawall-pdv-homologao`)                                                                                                |
| Ambiente     | `api-homologacao` (informado pelo titular; a transcrição de 22/09 não nomeia o ambiente)                                                                                          |
| SHA ensaiado | **DESCONHECIDO** — as capturas não identificam commit, imagem de container nem deployment                                                                                         |
| Fonte        | capturas do titular, transcritas em `docs/releases/evidence/ifood-homologation-assessment-2026-09-22.md`; **não** houve consulta autenticada ao Portal                            |

Esta rodada substitui os 50/60 de 12/09 e 17/09 como evidência mais recente
do módulo Order; os dois registros acima ficam como histórico. A **Regra 7**
(não abrir nova homologação enquanto o suporte não responder) fica sem objeto
para o Order — não há o que repetir. O que a rodada **não** prova continua o
mesmo da transcrição: Financial, Logistics, Shipping, Catalog, Review e
webhook têm homologação própria; uma loja real autorizada, uma conexão viva e
um pedido real atravessando o MaWall em produção ainda não foram observados
(em 25/09 o Portal não mostrava nenhuma loja de produção autorizada).

**Regra 8 — o que o wizard nunca exercita.** O wizard roda contra o app de
TESTE, fora de `NODE_ENV=production`. Todo ramo que só existe em produção
ficou **fora** dos 60/60, qualquer que seja a rodada:

- **política e grant** (`ifood-production-grants.service.ts` →
  `assertRequest`: `IFOOD_PRODUCTION_GRANT_REQUIRED`,
  `IFOOD_PRODUCTION_SOURCE_CHANGED`, `IFOOD_PRODUCTION_CREDENTIAL_CHANGED`);
- **allowlist de transporte** (`ifood-production-policy.ts` →
  `assertIfoodOrdersRequest`: só token, `GET /merchants` no diagnóstico,
  polling com `x-polling-merchants` igual à loja da conexão, ack e as rotas
  de pedido/disputa; o resto é `IFOOD_PRODUCTION_ENDPOINT_DENIED`);
- **filtro de merchant** (`ifood.adapter.ts`: `pollEvents` descarta evento de
  outro merchant ou sem merchant; `fetchOrder` recusa detalhe cujo
  `merchant.id` não é a loja, `IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH`);
- **sonda de catálogo** no teste de conexão (`NOT_PROBED` em produção) e o
  bloqueio do instantâneo de catálogo (`cachedPartnerCatalog`).

A prova desses ramos é **unitária**: `ifood-production-policy.spec.ts` (a
política nega antes do fio) e `ifood.adapter.production.spec.ts` (o que o
adapter faz depois que a política deixa passar — header forçado, evento
alheio descartado, detalhe de outra loja recusado). O primeiro exercício
real é o piloto com o app de produção sob grant. Como o app aprovado não tem
o módulo Merchant, o `GET /merchants` responde por recusa de módulo
(`IFOOD_MERCHANT_MODULE_REFUSED`, 26/09) e o grant entra com a dispensa
auditada do dono (`docs/integrations/ifood-so-order-e-events-2026-09-26.md`,
que substitui o plano de 25/09).
A partir da tarefa 356 (26/09, branch `claude/ifood-acesso-alternativo`;
antes de publicado, a API no ar ainda responde o 500 genérico) a recusa do
"Verificar acesso" chega ao painel como **502 com `code`**
(`IFOOD_MERCHANT_NOT_OWNED`, `IFOOD_MERCHANT_PROBE_FAILED`); a conexão
continua voltando a DRAFT com `lastErrorCode`.

Critérios adicionais que o avaliador (ou a análise final) olha:

- **Pedido AGENDADO** (orderTiming SCHEDULED) — **nota 2, corrigida em
  29/08**: confirmar em até **8 min do `createdAt`**, igual ao imediato. O
  critério oficial (Order > homologação, "Confirmação de pedidos") diz:
  _"Confirme pedidos dentro do SLA máximo de 8 minutos para pedidos DELIVERY e
  TAKEOUT, independente do orderTiming (imediato ou agendado)."_ Esta linha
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

| Campo (payload)                                       | Fila (campainha/card) | Detalhe do pedido        | Comanda impressa         |
| ----------------------------------------------------- | --------------------- | ------------------------ | ------------------------ |
| Bandeira do cartão / pago no app vs cobrar na entrega | —                     | ✅                       | ✅ bloco ENTREGA (22/08) |
| Troco (`cash.changeFor`)                              | —                     | ✅                       | ✅ (22/08)               |
| Cupom com patrocinador (IFOOD/MERCHANT)               | —                     | ✅                       | ✅ (22/08)               |
| CPF/CNPJ na nota                                      | —                     | ✅                       | ✅ (22/08)               |
| Observações dos itens                                 | — (ver nota 1)        | ✅                       | ✅                       |
| **Observações da entrega** em destaque                | ✅ destaque (22/08)   | ✅ seção própria (22/08) | ✅ seção ENTREGA (22/08) |
| displayId / localizador / código de coleta            | ✅ (22/08)            | ✅                       | ✅ (22/08)               |
| Endereço + complemento + referência                   | —                     | ✅                       | ✅ (22/08)               |
| Janela do agendado                                    | ✅ chip               | ✅                       | ✅ (22/08)               |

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

1. Imediato DELIVERY, pagamento no app → receber → Aceitar → KDS até **Marcar
   pronto** (ou **Confirmar pronto** na Tela de Tudo, no modo "Não tenho tela
   na cozinha"; nunca "Entregue ao salão" em pedido de canal) → **Saiu para
   entrega** no detalhe → CON. **Provado 21/08** (#3683) e de novo em 11/09
   (2953): ACCEPT_ORDER, START_PREPARATION, DISPATCH_ORDER SUCCEEDED. O corpo
   `{"deliveredBy": "MERCHANT"}` só passou a sair em 11/09.
2. Imediato → Aceitar → **Cancelar no iFood** com motivo da lista → CAN volta →
   pedido/comanda/itens cancelados. **Provado 11/09** (1173, código 501,
   REQUEST_CANCELLATION SUCCEEDED e CAN), ainda com o corpo antigo; o corpo
   `{"reason": "<código>"}` só passou a sair depois.
3. Imediato → **Recusar** com motivo → CAN. **A PROVAR no sandbox atual**
   (provado em julho).
4. Agendado (manual) → chip AGENDADO → Aceitar → comanda só na hora →
   startPreparation na hora → **confirmar o pronto** (KDS ou Tela de Tudo)
   → só então **Saiu para entrega**. **A PROVAR**. Agendado criado na
   véspera: desde 15/11 a varredura do pronto conta a janela de 24 h a partir
   do início do preparo, não da criação do vínculo, e avisa a retirada dele.
5. Confirmar no **Gestor de Pedidos** da loja de teste → fila local promove
   sem re-confirmar (diário ACCEPT_ORDER fechado por `partner-event:CFM`).
   **A PROVAR**.
6. Cancelar no Gestor de Pedidos → CAN → cancela local + auditoria
   `channel_order.cancelled_by_partner`. **A PROVAR**.
7. Dinheiro com troco + cupom iFood + observação de item + observação de
   entrega → conferir fila, detalhe e comanda impressa. **A PROVAR**.
8. TAKEOUT (se o gerador permitir) → Aceitar → pronto confirmado (KDS ou
   Tela de Tudo) → a varredura manda o readyToPickup sozinha em até ~30 s
   (`requestedBy producao-concluida`) → nunca despachar. O botão **Avisar o
   iFood** do passe é só a reserva, e só com **todas as praças** prontas:
   com o bar em outra tela ainda em preparo, ele responde 409 "Falta Bar
   marcar pronto antes de avisar o iFood." (`CHANNEL_READY_NOT_READY`, desde
   15/11). Com pedido de cancelamento do cliente sem resposta, nada avisa o
   iFood (o botão responde `CHANNEL_READY_CANCEL_PENDING` e a varredura pula
   o pedido): responder o cancelamento primeiro. **A PROVAR**.
9. Derrubar a API por 2 min com pedido pendente → subir → nada duplica, ack
   só depois do commit (22/08). **A PROVAR**.

## 4b. Ensaio do módulo Financeiro (sandbox, antes de abrir o chamado)

O sandbox só responde o Financial v3 com o header `x-request-homologation: true`
(sem ele: 404/400 — foi a "parede" de 31/07). O header é **ambiente**, não
configuração de conexão: `IFOOD_FINANCIAL_HOMOLOGATION_HEADER=true` no `.env`
local durante a homologação; em produção fica `false` (a credencial homologada
responde sem ele). Shapes provados por sonda em 22/08/2026
(`services/api/scripts/probe-ifood-financial*.ts`):

| API              | Rota                                                                                                                            | Limite                              | O que a tela mostra                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sales            | `GET /financial/v3.0/merchants/{m}/sales?beginSalesDate&endSalesDate&page`                                                      | **8 dias** por consulta (400 acima) | Vendas com sacola, comissão, taxa de pagamento, taxa de serviço, subsídio e saldo por pedido, ao lado da **nossa** estimativa e da divergência; exportação CSV |
| Financial Events | `GET .../financial-events?beginDate&endDate&page&size`                                                                          | 33 dias                             | Eventos com `trigger`, competência, período de apuração, responsável, **data esperada de repasse** e impacto no repasse                                        |
| Reconciliation   | `GET .../reconciliation?competence=YYYY-MM` → `{downloadPath, createdAt}` (CSV.gz, 32 colunas, `impacto_no_repasse`)            | mês                                 | Resumo (lançamentos, pedidos, líquido conciliado = soma das linhas SIM), por tipo, amostra e link para baixar                                                  |
| On-Demand        | `POST .../reconciliation/on-demand?beginDate&endDate` → 202 `{requestId}`; `GET .../on-demand/{id}` → `{status, downloadPath?}` | 33 dias                             | Pedir, verificar, ler o arquivo quando pronto                                                                                                                  |
| Settlements      | `GET .../settlements?beginPaymentDate&endPaymentDate`                                                                           | trimestre (nosso)                   | Repasses com tipo, status, data e conta mascarada                                                                                                              |
| Anticipations    | `GET .../anticipations?beginCalculationDate&endCalculationDate` (o par de pagamento responde 400)                               | trimestre                           | Antecipações (D+1/D+7) quando a loja tem plano                                                                                                                 |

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

| Item                      | Como está                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| URL a cadastrar no Portal | **`POST https://<host>/api/webhooks/providers/ifood`** (única por app; a conexão dona é resolvida pelo `merchantId` do corpo). A forma antiga `…/ifood/:publicId` continua por compatibilidade, mas **não cadastre mais** — o Portal aceita uma URL só.                                                                                                                                                                                                                                                                  |
| Assinatura                | `X-IFood-Signature` = HMAC-SHA256(corpo cru, clientSecret) em hex (base64 também aceito), tempo constante. O clientSecret é por conexão (selado): na URL única a assinatura é conferida contra cada conexão viva daquele merchant (normalmente 1; 2+ só se o mesmo merchant estiver cadastrado duas vezes — a que fecha vence).                                                                                                                                                                                          |
| Merchant sem conexão      | Na URL única o iFood entrega eventos de **todos** os merchants do app. Evento de merchant sem conexão ACTIVE/DEGRADED responde **202 e é descartado com log** (`Evento … do merchant … descartado`) — 401 faria o parceiro reentregar e derrubaria o ACK ratio do app inteiro. Cadastre a loja e o polling traz o que ficou.                                                                                                                                                                                             |
| IPs de origem             | `IFOOD_WEBHOOK_ALLOWED_IPS` (default: `34.202.11.230,34.228.183.194,44.207.41.97,44.208.105.236,54.85.55.192` — podem mudar). Conferido contra `req.ip` **antes** do HMAC; fora da lista = 401 sem detalhe, log só com o IP. **String vazia desliga.** Exige `TRUST_PROXY` correto para o proxy da frente (Railway), senão todo webhook chega com o IP do proxy e é recusado — se isso acontecer, o sintoma é 401 em massa com `origem <ip-do-proxy> fora da allowlist` no log; ajuste `TRUST_PROXY` ou esvazie a lista. |
| 202 imediato              | A rota autentica e grava o **recibo durável** (`IntegrationWebhookReceipt` com `payload` + `headers` do allowlist) numa transação curta, dentro de `IFOOD_WEBHOOK_ACK_BUDGET_MS` (2,5 s) — e responde 202. O GET do detalhe no parceiro e a materialização correm **depois**, no processador `processWebhookReceipts` (tick de 1 s do scheduler de integração, com lease). Estourar o orçamento ou falhar o claim = 503 (reentrega).                                                                                     |
| Crash                     | Recibo `PROCESSING` com payload sobrevive a restart: o próximo tick (ou o próximo processo) o reivindica quando o lease vence. Redelivery de evento já durável responde 202 (dedupe por `providerEventId` + hash do corpo).                                                                                                                                                                                                                                                                                              |
| 404 no detalhe (W7)       | Não fecha mais `PROCESSED` vazio. O processador reagenda em 1 s, 2 s, 4 s; persistindo, o recibo fica `FAILED` com `IFOOD_ORDER_DETAIL_UNAVAILABLE` e o **polling** (que não confirma o evento até ler o detalhe) resolve. Uma redelivery do parceiro reabre o recibo.                                                                                                                                                                                                                                                   |
| KEEPALIVE                 | Após o HMAC, `code`/`fullCode` = `KEEPALIVE` responde **202 `{ "merchantIds": [...] }`** sem claim/transação. Na URL única sem `merchantId` no corpo, a lista são os merchants de toda conexão viva cuja assinatura fecha (= a credencial do app).                                                                                                                                                                                                                                                                       |
| Flags                     | `IFOOD_WEBHOOK_ENABLED=true` (além de `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED`). Rota fechada responde 404.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Recibos                   | `Integrações > iFood > Saúde` lista os recibos (`source: PARTNER` = veio da URL pública). `payload`/`headers` são limpos quando o recibo fecha (PROCESSED/FAILED) — a linha de longa vida continua minimizada.                                                                                                                                                                                                                                                                                                           |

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
    nomes da doc de _Settlement_), então numa loja com plano de antecipação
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
