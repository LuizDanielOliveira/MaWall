# iFood: homologação concluída e ativação de produção ainda pendente

Data da avaliação: 22/09/2026. Código examinado: `d003aede3342b9c7dfcaf435aa4d9bd96933ad18` (main, merge da #311). Esta avaliação não altera flags, credenciais, conexões, pedidos ou a decisão de promoção do MaWall.

## O que a nova evidência comprova

As imagens fornecidas pelo usuário mostram o relatório do iFood Developer Portal para **mawall-pdv-homologao**, com aplicativo de testes **mawall-tecnologia-ltda-teste-c**, protocolo **POLLING**, data **22/09/2026**, estado **CONCLUDED** e **60/60 pontos**. A lista do Portal também mostra essa rodada como **Concluído**. Os seis cenários têm 10/10 e aprovação:

1. Pedido confirmado.
2. Pedido cancelado.
3. Pedido despachado imediato.
4. Pedido despachado agendado.
5. Heartbeat no Firefly.
6. Eventos no Firefly Audit.

Isso substitui o resultado de 50/60 das rodadas anteriores como evidência mais recente da homologação apresentada. Não há motivo para continuar descrevendo essa rodada como reprovada ou exigir que o usuário repita os mesmos seis testes. Os registros de 12 e 17/09 permanecem históricos.

A origem desta prova é **o material enviado pelo usuário**, não uma consulta autenticada ao Portal feita por esta avaliação. A imagem da primeira página do relatório, `codex-clipboard-ad1b5143-0614-4956-927b-52db6cc2175b.png`, tem SHA-256 `3409a15316bbae96ba3ac70277edb74bf9e9ef3ca29279db9e964905ceaa090d`. Não se deduz o SHA da aplicação homologada a partir dessas imagens: elas não identificam o commit, a imagem de container ou o deployment usado no ensaio.

Os cenários demonstrados cobrem o ciclo de pedidos e eventos por polling. **Não comprovam, por si, homologação de Financial, Logistics, Shipping, Catalog, Review ou do transporte por webhook.** A documentação oficial separa homologação por categoria e módulo. A autorização de uma loja de produção é outra etapa, posterior à homologação. Não foi observado neste material um impedimento adicional do iFood ao acesso às credenciais; sua disponibilidade e os módulos efetivamente liberados devem ser conferidos no aplicativo aprovado, sem presumir nova reprovação ou prazo de análise.

## O que está efetivamente publicado no MaWall

O [snapshot autenticado de 21:57:30 UTC](final-release-observation-2026-09-22T21-57-30-348Z-d003aede3342b9c7dfcaf435aa4d9bd96933ad18.json) identifica a API em `d003aede` e registra:

| Configuração observada       | Valor     |
| ---------------------------- | --------- |
| `IFOOD_ENABLED`              | `false`   |
| `INTEGRATION_WRITES_ENABLED` | `false`   |
| `TENANT_GUARD_MODE`          | `enforce` |

Portanto: **a homologação apresentada foi concluída com 100%; a integração de produção do MaWall ainda está desligada**. Não há nesta avaliação prova de uma loja real autorizada, conexão ativa e pedido real iFood percorrendo o MaWall.

Há também uma trava no código, anterior à aprovação agora apresentada:

- [`release-capabilities.ts`](../../../services/api/src/config/release-capabilities.ts), linhas 190–191, inclui `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED` em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` com `INT_01_NOT_CERTIFIED`.
- O mesmo arquivo, linhas 399–405, força essas capacidades para `false` em produção; linhas 486–491 produzem erro de preflight quando o valor solicitado é `true`. A dependência de sincronização também existe: linhas 319–321 e 377–379 exigem `INTEGRATION_SYNC_ENABLED=true` para escrita e iFood efetivos.
- [`production-deploy-preflight.ts`](../../../services/api/src/config/production-deploy-preflight.ts), linhas 398–404, mantém bloqueios próprios para `IFOOD_WEBHOOK_ENABLED` e `WEBHOOKS_ENABLED`. Linhas 546–560 retornam código de falha quando há issues.
- [`deploy/railway/api/railway.json`](../../../deploy/railway/api/railway.json), linhas 21 e 23, executa esse preflight antes da migração e antes de iniciar a API. **Ligar somente as variáveis na versão atual impede o novo deployment de iniciar**; o relatório de homologação não modifica esse código automaticamente.

Não se deve remover indiscriminadamente todas as travas INT-01. `INTEGRATION_WRITES_ENABLED` protege também os controllers de catálogo, loja, avaliações e Shipping, além dos pedidos. O [manifesto do adapter](../../../services/api/src/integrations/contracts/integration-provider-manifest.ts), linhas 44–53, descreve capacidades implementadas (`orders`, `store`, `catalog`, `reviews`, `finance`); essa lista não é prova de autorização desses módulos pelo iFood.

## O código do ensaio não está simplesmente faltando na main

A revisão de histórico confirmou:

- #247, **Cozinha e Pedidos: concluir Foco, Fluxo e detalhe iFood com correções operacionais**, foi integrada no merge `319d7fb99e14bceab5b59171e8ee4a0e0c66272f`. O head da branch `claude/foco-fluxo-pedidos`, `5144af0daf76fefea7a4de7d8714a718c4421e5f`, é ancestral de `d003aede`.
- #245, correção do `cancellationCode`, está em `d97187c10e812cf766bf58c180dfb37c91e025e0`, também ancestral de `d003aede`.
- `git log d003aede..origin/claude/foco-fluxo-pedidos` não encontrou commits exclusivos na referência examinada. O head foi conferido também pela API do GitHub.

Isso elimina a hipótese de que aquelas correções conhecidas continuam apenas nessa branch. Não identifica o deployment que produziu os 60/60, nem prova que todo fluxo iFood da main já foi exercitado em produção.

## Dois pontos de produto que precisam acompanhar a ativação

1. **Prontidão não pode ignorar para sempre a homologação concluída.** [`integration-production-readiness.ts`](../../../services/api/src/integrations/integration-production-readiness.ts), linhas 466–503, retorna `ACTION_REQUIRED` sempre para Order, Logistics e Financial. O comportamento foi escrito quando não havia registro confiável da aprovação. É preciso registrar evidência e escopo verificáveis para Order e apresentar separadamente os módulos não avaliados; não marcar os três como aprovados por causa dos 60/60.
2. **Testar conexão no MaWall também pode ativá-la.** [`integration-connections.service.ts`](../../../services/api/src/integrations/integration-connections.service.ts), linhas 591–622, muda a conexão para `ACTIVE` se o teste funcionar. O teste do adapter, [`ifood.adapter.ts`](../../../services/api/src/integrations/adapters/ifood.adapter.ts), linhas 1986–2044, autentica, consulta merchants e confere posse da loja; também sonda o catálogo. O botão não deve ser tratado como mera leitura durante a preparação do piloto. `ACTIVE` e a autorização de módulos também não são sinônimos de uma operação já comprovada.

## Roteiro de ativação por escopo

Esta é a sequência técnica proposta; **nenhuma etapa mutante foi executada nesta avaliação**.

1. **Conferir o aplicativo aprovado no Portal.** Registrar identificação do aplicativo de produção, estado da homologação, tipo centralizado/distribuído, módulos liberados e disponibilidade das credenciais. Vincular o relatório à matriz de escopo do MaWall. Aproveitar o aplicativo já aprovado quando ele for o aplicativo correto; não criar outro nem repetir a homologação sem necessidade demonstrada.
2. **Escolher o primeiro escopo operacional a partir dessa matriz.** A evidência atual sustenta começar por recebimento e gestão de pedidos via polling, com Merchant/Events/Order conforme as permissões efetivas. Financial, Logistics, Shipping, Catalog, Review e webhook só entram como disponíveis quando houver a autorização/prova correspondente. Não fazer a venda de pedidos depender de homologar módulos que não serão usados nessa primeira ativação.
3. **Preparar uma alteração de código que reconheça a aprovação e delimite a liberação.** Atualizar os bloqueios de capacidade e sua documentação para o escopo aprovado; preservar isolamento de tenant/filial, journal/idempotência e recusa de comandos/módulos fora do escopo. Ajustar o painel de prontidão para não continuar exigindo a homologação Order já apresentada. Publicar essa alteração antes de solicitar `true` às variáveis hoje bloqueadas. Manter os bloqueios de webhook não certificado e de `IFOOD_FINANCIAL_HOMOLOGATION_HEADER=true` em produção.
4. **Obter autorização da loja real.** No app centralizado, o caminho oficial é Meus aplicativos → Permissões → localizar loja → solicitar acesso → aprovação pelo responsável no Portal do Parceiro → novo access token. No app distribuído, usar o fluxo oficial de `userCode`/autorização. Conferir a loja retornada pelo parceiro; possuir um client ID válido sozinho não comprova acesso ao merchant.
5. **Preparar a conexão da filial e suas credenciais no destino existente.** O setup do MaWall usa `config.clientId`, `config.merchantId` e `secretRef`; o segredo é selado por tenant/filial/provider em `registerSecret` (linhas 1001–1052 de `integration-connections.service.ts`). Não colocar `clientSecret` no config, front-end, documento ou log. Manter o cadastro em `DRAFT` até o momento combinado de ativação; considerar que “testar” o torna ativo.
6. **Ativar apenas após o deployment preparado estar saudável.** Conferir `IFOOD_ENABLED=true`, `INTEGRATION_WRITES_ENABLED=true` e `INTEGRATION_SYNC_ENABLED=true` de forma coerente na API e nos processos que agendam/executam a sincronização, com as demais condições do preflight atendidas. O scheduler e o processador consultam a capacidade efetiva e a flag de sync, não somente a presença de credenciais. Manter webhook/fan-out desligados neste escopo de polling.
7. **Comprovar o primeiro fluxo autorizado de ponta a ponta.** Confirmar posse do merchant, mapeamento do cardápio necessário para materialização, recebimento do evento, pedido na fila/cozinha, confirmação e despacho pelo canal, cancelamento quando aplicável, ACK e heartbeat naturais. Conferir duplicação/replay, erros do parceiro, latência e recuperação. Uma resposta HTTP 202 ao comando não substitui a confirmação assíncrona do evento posterior. Registrar o SHA publicado e os IDs operacionais sanitizados.
8. **Encerrar o piloto com um resultado específico.** Declarar quais operações iFood estão disponíveis para aquela loja e quais não foram ativadas. Expandir lojas por autorização e observação. Se houver falha, pausar novas operações da conexão afetada e preservar o acompanhamento dos pedidos já aceitos; não tratar desligamento global indiscriminado como recuperação de pedidos em andamento.

O CI GitHub indisponível continua sendo uma limitação do gate formal do MaWall; não explica nem invalida os 60/60 do Portal. A homologação aprovada também não transforma automaticamente o candidato global em GO.

## Fontes oficiais consultadas

- [Política de homologação: categorias e módulos](https://developer.ifood.com.br/pt-BR/docs/getting-started/homologation/categories): o processo varia por categoria e módulo.
- [Solicitar acesso às lojas](https://developer.ifood.com.br/en-US/docs/getting-started/first-steps/request-access): exige homologação concluída, distingue app centralizado e distribuído e prevê autorização do responsável pela loja. Na documentação do app centralizado, o novo token é gerado depois da aprovação.
- [Criar um aplicativo](https://developer.ifood.com.br/en-US/docs/getting-started/first-steps/create-app): distingue aplicação SaaS centralizada, aplicação distribuída e seleção de módulos.
- [Homologação do módulo Financial](https://developer.ifood.com.br/pt-BR/docs/guides/modules/financial/homologation?category=FOOD): processo próprio de avaliação do módulo financeiro; não consta entre os seis cenários do relatório enviado.
- [Módulo Order](https://developer.ifood.com.br/pt-BR/docs/guides/order/): recepção por eventos e confirmação assíncrona, cujo resultado chega por evento posterior.

As páginas oficiais foram consultadas pelo mecanismo de pesquisa; algumas aberturas diretas responderam HTTP 403. A prova autenticada do estado do app no Portal e da permissão da loja continua separada desta leitura de documentação.
