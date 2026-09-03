# INT-01 — Liberação por decisão do dono, SEM certificação (2026-08-16)

> **Este documento não é uma certificação.** Os dois vizinhos nesta pasta
> (`dl01-certification-2026-08-14.md` e `ai01-readonly-certification-2026-08-14.md`)
> mapeiam aceite → teste, item por item. Aqui não existe esse mapa, porque a
> auditoria INT-01 **não foi feita**. O que existe é o registro de uma decisão
> tomada com o risco escrito na frente, e a lista honesta do que continua sem
> prova.

## O que foi liberado

Duas capacidades saíram de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` em
`services/api/src/config/release-capabilities.ts`:

| Capacidade | Código da parede removida | O que ela abre |
| --- | --- | --- |
| `IFOOD_ENABLED` | `INT_01_NOT_CERTIFIED` | O canal iFood: polling de pedidos, comandos ao parceiro, webhook do parceiro |
| `INTEGRATION_WRITES_ENABLED` | `INT_01_NOT_CERTIFIED` | Escritas em provider externo em geral; é a capability que a seção **Integrações** do admin exige (`apps/web/src/lib/section-access.js`) |

As outras quatro entradas continuam bloqueadas e **não foram tocadas**:
`PUBLIC_DELIVERY` (`DL_01_NOT_CERTIFIED`), `PUBLIC_PIX_ONLINE`
(`PX_01_PX_02_NOT_CERTIFIED`), `IMPERSONATION_ENABLED` (`SUP_01_NOT_CERTIFIED`)
e `SELF_SERVICE_ONBOARDING` (`SELF_SERVICE_ONBOARDING_NOT_CERTIFIED`).
`BETA_BLOCKED_AI_MODES` também segue inteiro.

## Quem decidiu, e sabendo de quê

O dono (Luiz) recebeu três opções nomeadas, com o risco escrito dentro de cada
opção, e escolheu textualmente **"destravar tudo, inclusive escrever no
iFood"**. O aviso que ele leu antes de escolher:

- mandar comando de produção para uma loja **não homologada** pode queimar o
  cadastro dele com o iFood;
- as tentativas de homologação são limitadas: **Order**, 1 tentativa a cada 4
  horas; **reprovar Logistics custa 15 dias** de espera para a próxima.

A execução desta decisão é esta mudança. Ela não partiu de iniciativa técnica e
não afirma que o pacote ficou pronto.

## O que o preflight deixou de recusar

`services/api/src/config/production-deploy-preflight.ts` recusava o **boot da
API** em **cinco** pontos: quatro carregavam o código `INT_01_NOT_CERTIFIED` e o
quinto era a parede de durabilidade `PROVIDER_IDEMPOTENCY_REQUIRED`, que não é
INT-01 mas recusava o boot exatamente com a env que esta liberação precisa
ligar. Os cinco saíram:

| Recusa removida | O que ela impedia |
| --- | --- |
| `INT_01_NOT_CERTIFIED` / `IFOOD_ENABLED` (via a lista de capacidades) | Subir a API com o canal iFood pedido ligado |
| `INT_01_NOT_CERTIFIED` / `INTEGRATION_WRITES_ENABLED` (idem) | Subir a API com escritas de integração pedidas ligadas |
| `INT_01_NOT_CERTIFIED` / `IFOOD_WEBHOOK_ENABLED` | Subir a API com a porta do webhook do parceiro habilitada |
| `INT_01_NOT_CERTIFIED` / `WEBHOOKS_ENABLED` | Subir a API com o fan-out de webhooks de saída habilitado |
| `PROVIDER_IDEMPOTENCY_REQUIRED` / `INTEGRATION_WRITES_ENABLED` | Subir a API sem journal/receipt durável anterior à chamada externa — **voltou no mesmo dia com critério novo; ver abaixo** |

**As outras paredes de durabilidade continuam de pé** e o preflight continua
recusando o boot por elas: `PAGSEGURO_IDEMPOTENCY_REQUIRED`,
`PUBLIC_PIX_REFUND_DURABILITY_REQUIRED`, `AI_EXTERNAL_PROVIDER_NOT_CERTIFIED`,
`AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED`, `AUTOPILOT_ROLLOUT_PAUSED`,
`INITIATIVE_ROLLOUT_PAUSED`, além de todo o contrato de proxy, isolamento de
tenant, canal de alerta, métricas e Redis.

## O que CONTINUA sem prova (leia antes de ligar)

1. **Nenhuma das três homologações do iFood foi feita.** `Order`, `Logistics` e
   `Financial` seguem pendentes no Portal do Desenvolvedor. O checklist da tela
   as marca `ACTION_REQUIRED` **por desenho** — nada no nosso banco pode provar
   uma aprovação que vive lá fora
   (`services/api/src/integrations/integration-production-readiness.ts`,
   `homologationItems()`).
2. ~~**Idempotência de escrita no provider.**~~ **FECHADO em 16/08/2026, depois
   desta liberação — e o diagnóstico original estava errado.** Ver a seção
   *"O risco #2 foi fechado"* abaixo: o recibo durável já existia; o que estava
   quebrado era a decisão no caso indeterminado. A parede
   `PROVIDER_IDEMPOTENCY_REQUIRED` voltou ao preflight com critério novo.
3. **Conciliação financeira é ESTIMATIVA.** Sem a homologação Financial, o
   custo do pedido vem da comissão configurada à mão na conexão, não dos
   repasses reais do parceiro (`financeItem()`, mesmo arquivo).
4. **Nenhum teste roda contra a API real do iFood.** As suites de
   `services/api/src/integrations` e `services/api/src/webhooks` exercitam
   adapters com stub e Postgres real — nunca tráfego com o parceiro.
5. **URL pública de webhook não existe — e o preflight parou de avisar.**
   Enquanto `IFOOD_WEBHOOK_ENABLED` estiver `false`, o recebimento depende de
   polling; ligar a flag sem URL HTTPS pública registrada e allowlist de IP faz
   o parceiro receber erro e marcar a loja como offline. **Medido em
   16/08/2026:** com um contrato de produção válido, `IFOOD_WEBHOOK_ENABLED=true`
   **sozinho** agora resulta em `{ok: true, issues: []}` — antes desta liberação
   o preflight recusava o boot com `INT_01_NOT_CERTIFIED`. Ou seja, um typo ou
   uma variável ligada por engano **não é mais barrada no deploy**. O que ainda
   fecha a porta é só o runtime, e ele fecha de verdade: `assertEnabled()` exige
   `IFOOD_ENABLED` **e** `INTEGRATION_WRITES_ENABLED` **e**
   `IFOOD_WEBHOOK_ENABLED` juntos, adapter sem verificador é recusado, e sem
   `clientSecret` legível a assinatura resolve `false`
   (`ifood-partner-webhook.service.ts`, `ifood.adapter.ts`). A defesa que se
   perdeu foi a de profundidade, não a última.
6. **A auditoria §28 de INT-01 não foi executada.** Não há mapa aceite → teste
   para este pacote, e não deve ser inventado um.

## O risco #2 foi fechado — e o diagnóstico estava errado

Esta seção corrige o registro. O risco #2 foi escrito acima como *"o comando
externo não tem `RefundIntent`-equivalente"*, ou seja, **não existe recibo
durável**. Ao ir construí-lo, o recibo já estava lá:

- `ProviderCommandJournal` (schema) grava a **intenção antes do fio**, com
  `@@unique([connectionId, idempotencyKey])`;
- `deriveCommandIdempotencyKey()` deriva a chave de (conexão, merchant, pedido,
  tipo) e **não da tentativa** — retentativa reusa a mesma chave; reemissão
  deliberada exige `attemptEpoch`;
- o escoamento (`drainProviderCommands`) reivindica a linha (`PENDING →
  IN_FLIGHT`, com reaper de claim órfão), chama o parceiro e carimba o desfecho.

**O defeito real era outro, e mais estreito:** a decisão no caso INDETERMINADO.
Com desfecho `UNKNOWN` (timeout, socket cortado) e tentativas sobrando,
`nextCommandState` devolvia `PENDING` com backoff — e a passagem seguinte do
escoamento **disparava o mesmo comando de novo**. A justificativa escrita no
próprio arquivo era *"repete com a mesma chave, deixando o provedor
deduplicar"*.

**Essa premissa é falsa para o iFood.** A `idempotencyKey` nunca vai no fio:
nenhuma requisição de `ifood.adapter.ts` a envia em header ou corpo — ela só
volta como `providerRef` no sucesso. O parceiro não tinha como deduplicar
coisa alguma. Um `dispatch` aceito cuja resposta se perdeu virava um segundo
`dispatch`. Era exatamente *despachar duas vezes*.

### O que mudou

`PROVIDER_COMMAND_REPLAY_SAFETY` (`provider-command-journal.ts`) classifica
**cada** comando de saída em `REPLAY_SAFE` (reenviar converge — estado
absoluto, como `PAUSE_CATALOG_ITEM`, ou um-efeito-por-alvo, como
`ACKNOWLEDGE_EVENTS`) ou `REQUIRES_CONFIRMATION`. As duas perguntas que estavam
coladas ficaram separadas:

| Desfecho | O parceiro processou? | O que acontece |
| --- | --- | --- |
| `SUCCESS` | sim | `SUCCEEDED`, com `providerRef` |
| `PERMANENT` | não, e ele disse isso | `REJECTED` — não repete, não reconcilia |
| `TRANSIENT` | **provadamente não** (5xx, 429, recusa pré-flight) | continua reenviando com backoff |
| `UNKNOWN` + `REPLAY_SAFE` | desconhecido, mas reenviar converge | continua reenviando |
| `UNKNOWN` + `REQUIRES_CONFIRMATION` | desconhecido | **para em `FAILED` na primeira dúvida**, para reconciliação |

Comando sem classificação cai no lado caro da dúvida (tratado como não
reenviável), e o boot nem chega lá — o preflight recusa antes.

### A troca inversa não foi feita

Trocar duplicata por pedido perdido seria pior, e isso está fixado em teste nos
dois sentidos: uma falha que **comprovadamente não chegou** ao parceiro (503)
continua sendo reenviada até entregar, e um comando cujo reenvio converge
continua sendo reenviado.

### A parede voltou ao preflight, com o critério certo

`checkProviderWriteDurability` substitui o `checkProviderIdempotency` removido.
A pergunta do boot deixou de ser *"a escrita está ligada?"* — que proibia a
escrita — e passou a ser *"todo comando que pode sair tem desfecho
classificado?"*. Com `INTEGRATION_WRITES_ENABLED=true` e o contrato completo, o
boot **passa**; com um comando sem classificação, ele é recusado com o mesmo
código histórico `PROVIDER_IDEMPOTENCY_REQUIRED`. Com a escrita desligada nada é
cobrado.

Ela **tem como reprovar**, e não é decorativa: o enum de comandos deste
repositório cresce por migration antes de o client Prisma conhecer o valor (o
próprio adapter compara comandos por string com essa justificativa escrita), de
modo que um comando novo entra sem nenhum erro de compilação. Por isso a
completude é lida em **runtime** (`unclassifiedProviderCommandTypes`).

### O que sobra (honestamente)

- **Não há ação de operador que marque um comando como reconciliado.** Um
  comando parado em `FAILED` fica lá. Por isso a visibilidade entrou como
  **série de métrica** e não como alerta: sem ação para encerrá-lo, um alerta
  reabriria a cada varredura depois de cada dispensa. A série nova é
  `restaurant_os_integration_unconfirmed_commands{type}`, alimentada pela sonda
  que já existia. Construir a ação de reconciliação (endpoint + `ABANDONED` com
  motivo + tela) é o próximo passo natural, e não foi feito aqui.
- **A correção vale para o caminho enfileirado** (`sendCommand` → diário →
  escoamento), que é o das transições de pedido: confirmar, preparar,
  despachar, concluir, cancelar. As escritas **síncronas** do adapter
  (`createInterruption` do "pausar loja", `createPartnerCategory` da publicação
  de catálogo) não passam pelo diário. A de entregador
  (`channel-shipping.service.ts`) já tem recibo próprio e trata o
  indeterminado corretamente (`RESPOSTA_NAO_CONFIRMADA`, sem retentativa
  automática); `putOpeningHours` e `deleteInterruption` são idempotentes por
  natureza (PUT de semana inteira, DELETE por id).
  - `createInterruption` (**"pausar loja"**) **foi corrigida junto**: o iFood
    absorve reenvio de janela idêntica, mas a janela nasce de `new Date()`, e o
    segundo clique manda uma janela *deslocada* — outra pausa. O erro genérico
    dizia *"tente novamente em instantes"*, ou seja, convidava para a pausa
    dupla. Agora o desfecho indeterminado (timeout, ou o 2xx sem id) responde
    `CHANNEL_MERCHANT_PAUSE_UNCONFIRMED` mandando **conferir antes de repetir**,
    enquanto a recusa provada do parceiro continua sendo tratada como recusa.
  - `createPartnerCategory` (publicação de catálogo) foi escrita aqui como
    **em aberto** e **foi FECHADA em 16/08/2026, depois desta liberação** — ver
    *"O risco #2.1"* abaixo. Ela tinha guarda de lease e de prazo, mas não
    recibo por seção: um replay da publicação depois de uma resposta perdida
    podia criar a seção duas vezes. **Não move dinheiro nem estado de pedido**
    (o dano é seção duplicada visível no cardápio).
- Nada de banco mudou: **não há migração nesta correção.**

### Prova executada (correção do risco #2)

| Suite | Antes | Depois |
| --- | --- | --- |
| API — `src/integrations`, `src/webhooks`, `src/config` | 73 suites / **1566** testes, verde | 73 suites / **1584** testes, verde |
| API — unit completo (`test/jest-unit.json`) | 405 suites / **4319** testes, verde | 405 suites / **4337** testes, verde |
| Web — `channel-merchant-contract.test.mjs` | **18** testes, verde | **19** testes, verde |
| `tsc --noEmit -p tsconfig.build.json` | verde | verde |
| `pnpm --filter api lint` (orçamento) | dívida 938 | dívida **928**, `no-unsafe-return` 34/34 |
| `pnpm gate:local` (16 etapas) | — | verde |

O teste que prende o defeito é
`drainProviderCommands: timeout depois do parceiro aceitar` →
*"nao reexecuta no parceiro o comando cuja resposta se perdeu"*
(`integration-sync.service.spec.ts`). Ele roda o escoamento **duas vezes** sobre
um diário com estado real: na primeira o parceiro aceita e a resposta se perde;
na segunda o comando não pode mais ser alcançado.

**Ele foi medido a falhar sem a correção**, e não só a passar com ela: com a
regra nova desativada, o mesmo teste acusa `DISPATCH_ORDER` chegando **duas
vezes** ao parceiro. Os dois testes vizinhos no mesmo bloco fixam a troca
inversa (503 continua sendo reenviado até entregar; comando que converge
continua sendo reenviado).

## O risco #2.1 — a última escrita direta sem recibo

`createPartnerCategory` era a peça que a correção do risco #2 deixou de fora, e
o próprio código já a acusava: *"o único POST do fluxo que não é idempotente (o
parceiro não deduplica seção por nome)"*.

**O que protegia, e o que não protegia.** A publicação tinha guarda de lease
(exclusividade) e de prazo (orçamento de parede). Nenhuma das duas cobre o caso
que importa: a **resposta perdida**. Com o POST aceito e a resposta nunca
chegando, o efeito no iFood sumia sem rastro daqui — e a publicação seguinte,
que replaneja lendo o catálogo do parceiro, não encontrava a seção no
instantâneo que acabara de ler e criava "Bebidas" outra vez. Duas seções
idênticas na vitrine, que só saem na mão, pelo Portal.

**O conserto usa o recibo que já existia**, sem mecanismo novo: a linha do
`ProviderCommandJournal`, escrita **antes do fio** (`IN_FLIGHT`, nunca
`PENDING`) e carimbada depois dele por `nextCommandState` — a mesma máquina de
estados do caminho enfileirado. A chave sai de `deriveCommandIdempotencyKey`
sobre (conexão, catálogo, seção normalizada): o alvo aqui não é um pedido, então
`merchantRef` guarda o `catalogId` e `externalId` o nome já normalizado — o
mesmo trio `(merchantRef, externalId, type)` que o índice de alvo já indexa.

**A decisão no replay** (`catalogCategoryReceiptDecision`):

| Recibo | Decisão | Por quê |
| --- | --- | --- |
| ausente | cria | nada foi tentado |
| `REJECTED` | cria | o parceiro respondeu recusando: nada existe lá |
| `PENDING` | cria | `TRANSIENT`, e aqui `TRANSIENT` só nasce de requisição que comprovadamente não saiu do processo |
| `SUCCEEDED` + id | **reusa o id** | a seção existe; o instantâneo do parceiro é que ainda não propagou |
| `IN_FLIGHT`, `FAILED`, `ABANDONED`, ou `SUCCEEDED` sem id | **não cria** e pede conferência | a seção pode existir lá |

O desfecho novo é `UNCONFIRMED`, e ele **não colapsa com `FAILED`** — mesma
escolha do Sob Demanda (`RESPOSTA_NAO_CONFIRMADA`) e da pausa de loja
(`CHANNEL_MERCHANT_PAUSE_UNCONFIRMED`): "falhou" convida a repetir, e repetir é
o que põe a segunda seção na vitrine.

**Três defeitos vizinhos apareceram junto e foram fechados:**

1. **`IFOOD_CATEGORY_ID_ABSENT` era lido como recusa.** O 2xx sem `id` — o pior
   caso do lote, porque a seção provavelmente EXISTE do outro lado — era lançado
   com `retryable` no default `false`, e `partnerDefinitelyRefused` respondia
   "recusou", liberando a duplicata. Agora vai com `retryable: true`, pelo mesmo
   raciocínio (e com o mesmo comentário) do `EXTERNAL_ORDER_WITHOUT_ID`.
2. **O reaper do escoamento apagava a dúvida do recibo.** Ele devolvia a
   `PENDING` *qualquer* `IN_FLIGHT` com mais de 5 minutos, inclusive uma linha
   que nunca foi claim dele — e `PENDING` é exatamente o estado que a publicação
   seguinte lê como "nada foi criado lá". Passou a filtrar pelos tipos que
   aquele adapter envia, igual à eleição logo abaixo.
3. **`partnerDefinitelyRefused` morava em `channel-shipping.service.ts`.** Mudou
   para junto do gêmeo `requestNeverDispatched`, em
   `contracts/integration-adapter.ts`: a pergunta é a mesma para toda escrita
   síncrona que não pode sair duas vezes.

**O recibo vence em 6 horas, de propósito.** Ele só precisa vencer a listagem do
parceiro enquanto ela pode não ter propagado (minutos). Sem vencimento vira
armadilha: quem apaga a seção no Portal ficaria preso para sempre reusando um id
morto, com os itens daquela seção recusados um a um e nenhum caminho para
recriá-la. Passada a janela, quem manda volta a ser o catálogo do parceiro — que
é a doutrina do resto do arquivo.

### Prova executada (risco #2.1)

| Suite | Antes | Depois |
| --- | --- | --- |
| API — unit completo (`test/jest-unit.json`) | 405 suites / **4337** testes, verde | 405 suites / **4353** testes, verde |
| API — integração (Postgres real) | — | 72 suites / **544** testes, verde |
| Web — `catalog-publication-contract.test.mjs` | — | **25** testes, verde |
| `pnpm --filter api lint` (orçamento) | dívida 938 | dívida **932**, nenhum teto levantado |
| `pnpm gate:local --com-banco` (18 etapas) | — | **verde** |

Os 16 testes novos ficam em dois arquivos. Os do serviço rodam **duas publicações
na mesma aparelhagem**, porque o que se prova não é o retorno de uma chamada e sim
o que a segunda execução lê do que a primeira gravou: *"resposta perdida depois de
o parceiro criar a seção: o replay NÃO cria de novo"* (o POST sai **uma** vez em
duas publicações) e, do outro lado da moeda, *"recusa PROVADA do parceiro continua
retentável"* (sai **duas** vezes, e a segunda cria). Os do diário fixam a decisão
estado a estado, incluindo o vencimento da janela.

Um teste que já existia mudou de fixture junto, e a mudança é o próprio conserto:
ele simulava "recusa HTTP 422" com um `Error` cru. Um `Error` cru não prova recusa
nenhuma — agora ele lança o `IntegrationAdapterError` que o adapter real lança.

**Esta correção TEM migração**, ao contrário da do risco #2:
`20260816120000_recibo_da_secao_do_catalogo` adiciona
`CREATE_CATALOG_CATEGORY` ao enum `ProviderCommandType`. É aditiva
(`ADD VALUE IF NOT EXISTS`), nenhuma linha existente muda, e processos N-1
continuam válidos porque nunca consultam o valor. O comando **não entra em
`supportedCommands` de adapter nenhum** — o escoamento nunca o elege, que é o
ponto: reenvio automático é o efeito que o recibo existe para impedir.

## Estado medido de produção (16/08/2026)

Produção **não tem nenhuma credencial do iFood**. As únicas variáveis `IFOOD_*`
no serviço são `IFOOD_ENABLED=false` e `IFOOD_WEBHOOK_ENABLED=false` — não há
`clientId`, `clientSecret`, `merchantId` nem token.

Consequência prática: **esta mudança entrega a TELA, não a conexão.** Com o
código destravado e as variáveis ainda em `false`, nada muda em produção. A
ligação real com o iFood só passa a existir quando houver credencial — e
credencial vem junto da homologação.

## O que o dono precisa fazer, na ordem

1. **Conta com CNPJ no Portal do Desenvolvedor do iFood** e a aplicação criada
   (é ela que gera `clientId` e `clientSecret`).
2. **Homologação Order** — self-service: confirmar, cancelar, despachar e
   concluir um pedido de teste. *1 tentativa a cada 4 horas.*
3. **Homologação Logistics** — sessão agendada de 45 a 60 minutos com acesso
   remoto; o código de entrega (`verifyDeliveryCode`) é obrigatório na
   demonstração. *Reprovar custa 15 dias.*
4. **Homologação Financial** — CNPJ + formulário no Portal. Até ela, a
   conciliação continua por estimativa.
5. **URL pública HTTPS** para o webhook, registrada no Portal, com allowlist
   dos IPs do parceiro — só então `IFOOD_WEBHOOK_ENABLED=true` faz sentido.
6. **Ligar as variáveis** no serviço `intelligent-charm` da Railway:
   `INTEGRATION_WRITES_ENABLED=true`, `INTEGRATION_SYNC_ENABLED=true` e
   `IFOOD_ENABLED=true`. As três juntas — a resolução exige
   `INTEGRATION_SYNC_ENABLED` como dependência, e sem ela as duas capacidades
   continuam resolvendo desligadas.

   > ### ⚠️ NÃO EXECUTE O PASSO 6 ANTES DO 6a. Hoje ele derruba a produção.
   >
   > **Aviso acrescentado em 03/09/2026.** Quando este documento foi escrito
   > (16/08), o código estava destravado — é o que diz o parágrafo acima, e era
   > verdade então. **Deixou de ser.** Hoje `IFOOD_ENABLED` e
   > `INTEGRATION_WRITES_ENABLED` estão de volta em
   > `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`
   > (`services/api/src/config/release-capabilities.ts:178-179`), com o código
   > `INT_01_NOT_CERTIFIED`.
   >
   > Em produção, capacidade dessa lista **pedida como verdadeira** vira um
   > problema de preflight (`release-capabilities.ts:454-459` — o problema nasce
   > do valor PEDIDO, e forçar `false` depois não o apaga). O preflight sai com
   > código 1 (`production-deploy-preflight.ts:556-560`), e
   > `deploy/railway/api/railway.json` encadeia
   > `deploy:preflight:api && ... start:prod`.
   >
   > Ou seja: ligar essas variáveis hoje **não liga o iFood. Impede a API de
   > subir** — a loja inteira sai do ar, junto com Pix e cartão, que estavam
   > funcionando.
   >
   > **6a. Antes disso, um PR de código** (trabalho nosso, não do dono): remover
   > as duas entradas de `release-capabilities.ts:178-179`, decidir sobre
   > `IFOOD_WEBHOOK_ENABLED`/`WEBHOOKS_ENABLED` em
   > `production-deploy-preflight.ts:399-405`, ajustar os testes que **afirmam**
   > a parede, e anexar o relatório da homologação em
   > `docs/releases/int01-certification-<data>.md`. Só depois de publicado é que
   > o passo 6 significa alguma coisa.
   >
   > **Mantenha `IFOOD_FINANCIAL_HOMOLOGATION_HEADER` desligado para sempre.**
   > Ele é parede própria (`production-deploy-preflight.ts:406-414`), não cai com
   > homologação nenhuma: faz o iFood responder extrato **sintético**, e em
   > produção a tela financeira inteira mentiria.
7. **No MESMO change**, atualizar `BETA_PROFILE` em
   `scripts/lib/release-candidate.mjs` e `betaProfile` em
   `docs/releases/rel-00-beta-candidate.json` para `"true"`. O ensaio de release
   compara o perfil declarado com o que produção serve
   (`validateFeatureFlags`, `scripts/lib/release-rehearsal.mjs`): mexer em só um
   dos lados deixa o gate vermelho contra a realidade.
8. **Criar a conexão** em Integrações com `merchantId`, `clientId` e
   `clientSecret`. Sem os três a conexão não é criada, e sem conexão nenhum
   comando sai.

## O que continua fail-closed depois desta liberação

Nada aqui virou "sempre ligado". A ausência continua significando desligado:

- env ausente, `false`, vazia ou inválida → capacidade resolve **desligada**
  (`configuredBoolean`, `release-capabilities.ts`);
- `INTEGRATION_SYNC_ENABLED` ausente → `INTEGRATION_WRITES_ENABLED` e, por
  dependência, `IFOOD_ENABLED` resolvem **desligadas**;
- `ReleaseCapabilityGuard` continua respondendo **404** (recurso inexistente,
  não 403) para rota de capacidade desligada;
- a porta do webhook do parceiro exige `IFOOD_ENABLED` **e**
  `INTEGRATION_WRITES_ENABLED` **e** `IFOOD_WEBHOOK_ENABLED`, além de
  assinatura HMAC válida
  (`services/api/src/webhooks/ifood-partner-webhook.service.ts`);
- os jobs de fundo `IntegrationSync` e `WebhookDelivery` só rodam com a
  capacidade ligada (`background-job.processor.ts`, `isEnabled`);
- comando de saída **sem classificação de reenvio** é tratado como não
  reenviável (`isReplaySafe` responde `false` para o que não está no contrato),
  e antes disso o preflight já recusa o boot com
  `PROVIDER_IDEMPOTENCY_REQUIRED`;
- desfecho **indeterminado** nunca vira conclusão: o comando para em `FAILED`,
  que pelo contrato do schema significa *efeito desconhecido*, e não em
  `SUCCEEDED` nem em `REJECTED`.

## A tela passou a dizer a verdade

`apps/web/src/components/integrations/IntegrationCenter.tsx`:

- **aviso de liberação sem homologação abre a página**, antes das ações e dos
  KPIs — o badge verde do topo já enganou uma vez, em 06/08/2026, e custou
  horas. Ele afirma as três coisas: liberado sem certificação INT-01, loja
  **não homologada**, e sem credencial nada sai;
- **o checklist de prontidão passou a ser a primeira coisa útil da conexão**,
  acima dos botões de ação e do formulário de replay (antes vinha depois deles);
- **reconciliar** passou a obedecer a mesma trava de testar/sincronizar/replay
  (`canRunIntegrationOperations`): numa conexão `DRAFT`/`PAUSED`/`DISCONNECTED`
  não há espelho para comparar, e o clique produzia um resultado vazio com cara
  de veredito.

Textos nos DOIS catálogos (`pt-BR.integrations.ts` e `en-US.integrations.ts`,
bloco `integrations.center.uncertified`), com o contrato de paridade em
`apps/web/src/lib/integration-readiness-contract.test.mjs`.

## Prova executada (16/08/2026)

| Suite | Antes | Depois |
| --- | --- | --- |
| API — `src/integrations`, `src/webhooks`, adapters, `release-capabilities`, `release-capability.guard`, `production-deploy-preflight` | 63 suites / **1395** testes, verde | 63 suites / **1420** testes, verde |
| API — unit completo (`test/jest-unit.json`) | 405 suites / **4318** testes (1 vermelho já com a mudança aplicada, corrigido) | 405 suites / **4319** testes, verde |
| Web — `integration-readiness-contract.test.mjs` | **16** testes, verde | **20** testes, verde |
| Web — `apps/web/src/lib/*.test.mjs` (medido depois) | — | **1017** testes, verde |
| `scripts/check-deploy-contract.mjs` | verde | verde |
| `scripts/tests/release-candidate.test.mjs` | 13 testes, verde | 13 testes, verde |
| `pnpm --filter @restaurant-os/web build` (`tsc -b` + vite) | verde | verde |

A suíte completa do web só foi medida depois da mudança (1017 verdes); o recorte
que muda é o arquivo de prontidão, 16 → 20. No lado da API o `+25` do recorte e
o `+1` do total refletem a mesma coisa: os testes que afirmavam "some no beta de
produção" viraram pares que afirmam os DOIS sentidos, e um deles absorveu casos
que antes eram um teste só.

Testes novos que fixam o comportamento nos dois sentidos:

- `release-capabilities.spec.ts` → bloco *"INT-01 liberado por decisao do dono,
  sem certificacao"*: env ligada resolve **ligada**; env desligada, inválida,
  vazia ou ausente resolve **desligada**; sem `INTEGRATION_SYNC_ENABLED` nada
  liga; **as outras quatro paredes continuam bloqueadas**.
- `production-deploy-preflight.spec.ts` → *"aceita iFood e escritas de
  integracao ligadas no contrato de producao"* (boot não é mais recusado) e
  *"as outras quatro paredes condicionais continuam recusando o boot"*.
- `release-capability.guard.spec.ts` → a rota abre com a env e continua fechada
  sem a flag, sem a dependência e com valor inválido; as paredes de Pix,
  impersonação e onboarding seguem invisíveis.
- `ifood-partner-webhook.service.spec.ts`, `integration-provider-webhook.service.spec.ts`,
  `webhook-delivery.lifecycle.spec.ts`, `webhook-delivery.enqueue.spec.ts`,
  `background-job.processor.spec.ts` → mesma forma: liga com a env, fecha sem
  ela, e desligado continua sem consultar banco nem reservar cota.

## Como reverter

Uma linha de cada lado, e o estado anterior volta inteiro:

1. reintroduzir `IFOOD_ENABLED: 'INT_01_NOT_CERTIFIED'` e
   `INTEGRATION_WRITES_ENABLED: 'INT_01_NOT_CERTIFIED'` em
   `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`;
2. reintroduzir as recusas do preflight de `IFOOD_WEBHOOK_ENABLED` e
   `WEBHOOKS_ENABLED`, cujos comentários no arquivo dizem exatamente o que
   faziam e por quê.

**Não reintroduza o `checkProviderIdempotency` antigo.** Ele foi substituído
por `checkProviderWriteDurability`, que já está de pé e cobra a coisa certa; o
antigo recusava o boot pelo simples fato de a escrita estar ligada. Reverter a
liberação das capacidades não exige — nem deve — desfazer a correção de
durabilidade, que é independente e vale com a escrita ligada ou desligada.

Nada de banco muda nesta liberação: não há migração associada.
