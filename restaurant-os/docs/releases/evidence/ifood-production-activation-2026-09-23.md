# iFood: passagem da homologação à operação real

Inspeção autenticada em 23/09/2026 UTC, a partir da `main` `5f8346331b480a2125e4ff10b38d75c9855632ab`. O objetivo solicitado é receber e operar pedidos reais de restaurantes autorizados no MaWall. Esta nota não declara a integração liberada.

## Estado externo confirmado

- O aplicativo centralizado `MaWall PDV — Homologação`, clientId `a448a87e-77de-42b8-8be3-4fd2baad0579`, continua **Em revisão**.
- A aba Permissões informa que **nenhum merchant autorizou o aplicativo**.
- O relatório fornecido pelo titular mostra 60/60 nos seis cenários Order/Events via POLLING em 22/09. Isso não é aprovação de Catalog, Financial, Review, Shipping ou Logistics.
- O perfil empresarial já está preenchido. Não foi solicitado novo cadastro nem repetição do 60/60 nesta inspeção.

A [documentação oficial sobre os status](https://developer.ifood.com.br/pt-BR/docs/getting-started/homologation/overview), lida no navegador autenticado, distingue a solicitação **Concluído** (etapas terminadas, aguardando validação da equipe) da solicitação **Aprovado**. O aplicativo **Em revisão** está em avaliação; **Homologado** significa que os módulos foram certificados e o aplicativo está apto para produção. O resultado automatizado 60/60 não deve ser descrito como aprovação final quando o próprio portal ainda mostra revisão.

O chamado existente **33516836** trata da antiga reprovação do cancelamento. Em 22/09 o analista confirmou instabilidade no Wizard/logs e pediu que a homologação fosse refeita. Foi preparada, sem envio, uma resposta no mesmo chamado informando o novo 60/60 e pedindo conclusão da aprovação de Order/Events. Envio depende da autorização específica do titular; não foi aberto chamado duplicado nem copiada credencial.

## Condições internas para ativação

`release-capabilities.ts` ainda bloqueia `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED` em produção com `INT_01_NOT_CERTIFIED`. O preflight de produção também rejeita o opt-in. Portanto mudar apenas variáveis Railway não ativaria a integração.

Remover a barreira genérica seria excessivo: rotas, adapters e tarefas periódicas compartilham a escrita de integrações com outros módulos e providers. O agendador chama também conciliação financeira, logística, avaliações e catálogo. A evidência estática de 60/60 declara um clientId, mas não autentica a identidade da credencial efetiva ou os escopos concedidos em runtime.

O menor caminho produtivo precisa de:

1. Aprovação externa do app e autorização do restaurante real; identificação da filial MaWall correspondente.
2. Política específica de iFood Order/Events, fechada por padrão, associando clientId efetivo, revisão de credencial, merchant e tenant/filial. A chave de escrita genérica e os outros providers permanecem independentes.
3. Verificação autenticada da posse da loja e enforcement dos endpoints/comandos permitidos também no adapter/transporte, consumo das filas e tarefas periódicas. UI ou booleano documental sozinhos não bastam.
4. Configuração da conexão e mapeamentos da filial, novo token após a autorização e piloto observado: polling natural, persistência/ACK, confirmação, preparo, despacho/retirada, cancelamento e sincronização de estados.
5. Registro da operação real e de critérios de interrupção antes de disponibilizar o fluxo a mais restaurantes.

A política descrita acima é trabalho ainda necessário, não implementação entregue por esta nota. Nenhuma variável produtiva, segredo, grant, pedido, autorização de merchant ou estado do provedor foi alterado nesta inspeção. A identificação da primeira loja real foi solicitada ao titular.

## Correção preparatória de conexão

A revisão encontrou uma falha local de transição: uma conexão iFood ainda `DRAFT` podia se tornar `DEGRADED` após falhar a primeira verificação e assim ficar elegível à sincronização. A correção desta branch mantém o rascunho nas falhas, incluindo resposta de health negativa, e protege a escrita contra pausa/troca concorrente de credencial.

Essa correção não certifica conexões antigas: `lastHealthAt` registra sucesso e falha, e `ACTIVE` não é comprovante durável de autorização. Linhas legadas não serão alteradas automaticamente. A ativação de produção continua dependendo da política e da autorização externa descritas acima.

## Diagnóstico acessível no painel

Foi reproduzido o 403 em `/app/integrations`, mesmo com sessão válida: a rota inteira exigia a capability de escrita antes de montar o diagnóstico somente leitura já disponível na API. A rota passa a exigir `settings.view`; consultas de configuração e ações continuam exigindo `settings.manage` e a capability de escrita estritamente `true`.

Sem essa autoridade de gestão, o componente monta somente o painel de diagnóstico e sua consulta GET. Não monta hooks de configuração, não usa dados de conexões em cache e não oferece ações ou atalhos para controles ausentes. A revogação da permissão também esconde resultados em cache. Não foram alteradas permissões na API nem flags produtivas.

## Validação local e limites

- API: 38/38 testes focados passaram, incluindo 13 novos casos de falha inicial, escopo tenant/filial e respostas concorrentes; TypeScript e ESLint dos dois arquivos passaram.
- Web: 113/113 testes focados passaram, incluindo montagem React/JSDOM com QueryClient real, cache, deep link, revogação e retry da consulta; TypeScript e ESLint dos arquivos TS/TSX alterados passaram.
- Revisão independente dos dois conjuntos sem achados concretos; `git diff --check` passou.
- As corridas foram exercitadas em testes com mocks, não em concorrência de banco produtivo. A validação React/JSDOM não equivale a teste em aparelho físico.
- GitHub Actions continua indisponível por orçamento, conforme decisão do titular. Estes resultados não substituem o CI oficial nem alteram a decisão de lançamento.
- Publicação e verificação do comportamento produtivo precisam de evidência posterior ao merge. Esta nota registra correções preparatórias e não declara operação real de iFood.
