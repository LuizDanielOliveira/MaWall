# Pedidos, Cozinha e Bar — estudo e implementação de UI/UX

Data: 13/09/2026. Base: `main@319d7fb99e14bceab5b59171e8ee4a0e0c66272f`.
Branch: `codex/operacao-ui-20260913`.
Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`.

## Problema e objetivo

A captura fornecida mostra três faixas com molduras independentes antes da lista de pedidos: recebimento do link, supervisão/impressão e busca/filtros. Elas consomem altura, repetem a mesma hierarquia e deslocam o trabalho principal para a metade inferior do monitor. No detalhe, a sequência de caixas aninhadas reforça a fragmentação. Uma composição visual mais compacta precisa preservar legibilidade, não apenas diminuir fonte e espaçamento.

O objetivo é dar continuidade à área de trabalho e organizar a interface pela frequência e consequência das decisões. A mesma linguagem se aplica a Pedidos e à produção, com composição própria para cada tarefa. A implementação conserva as regras operacionais corrigidas no PR #247: disponibilidade remota, permissões, conclusão de canal, seleção, paginação, instruções completas e cancelamento de movimento.

Este documento registra uma decisão de design fundamentada e sua validação de engenharia. Não houve estudo de campo com cozinheiros/atendentes nem teste moderado de usabilidade; não se apresenta preferência estética ou inspeção automática como pesquisa com usuários.

## Referências primárias consultadas

As referências são exemplos pertinentes ao problema, não uma classificação objetiva dos melhores produtos. A aplicação é original e não reproduz telas, identidade ou código desses produtos.

| Referência | Princípio aplicado |
| --- | --- |
| [Toast — New KDS Experience](https://support.toasttab.com/en/article/Grid-KDS-Overview) | Densidade adequada ao dispositivo, anatomia consistente e acesso explícito ao restante da fila. |
| [Toast — Item and Order Fulfillment](https://support.toasttab.com/en/article/Item-and-Order-Fulfillment-on-KDS) | Distinguir conclusão por item/ticket e disponibilizar recuperação de ações suportadas. |
| [Toast — Item Fire by Prep Time](https://support.toasttab.com/en/article/Item-Fire-by-Prep-Time) | Separar visualmente agendamento, início e conclusão; não simular envio automático por tempo sem capacidade real de backend. |
| [Square — Complete and recall orders](https://squareup.com/help/us/en/article/8171-complete-orders-with-square-kds) | Comunicar o alcance da conclusão por estação/pedido e os limites da reversão quando outros sistemas foram notificados. |
| [Carbon — Data table](https://carbondesignsystem.com/components/data-table/usage/) | Aproximar busca, filtros e comandos dos dados; separar ações globais das ações de cada registro. |
| [Carbon — Motion](https://carbondesignsystem.com/elements/motion/overview/) | Movimento breve para continuidade e confirmação; alternativa reduzida sem perder informação. |
| [NN/g — 8 Design Guidelines for Complex Applications](https://www.nngroup.com/articles/complex-application-design/) | Hierarquia de informação e divulgação progressiva orientadas ao trabalho, preservando contexto durante tarefas complexas. |

## Composição proposta

### Pedidos

- Um único espaço contínuo reúne ferramentas e trabalho. A identificação da página continua no cabeçalho do sistema.
- Busca, origem, filtros e criação recebem uma hierarquia comum. A faixa textual redundante de supervisão deixa de consumir uma linha própria.
- Impressão mantém indicador de estado e acesso explícito às opções. Pausa/retomada continua disponível e é distinguida do estado da conexão.
- A fila de compras do link tem transporte, autorização e estado independentes. Pedidos pagos aguardando revisão continuam evidentes, mesmo com filtros comerciais ativos.
- Filtros ativos devem ser compreensíveis depois de fechar o painel, removíveis individualmente e limpáveis em conjunto.
- A lista e o detalhe recebem a altura útil restante. Em janelas baixas, reduzir ferramentas periféricas precede qualquer redução do conteúdo operacional.
- O detalhe usa títulos, divisórias e espaçamento para agrupar conteúdo. Entrega e pagamento conservam destaque por consequência operacional; itens, notas, modificadores e histórico continuam acessíveis.

### Cozinha e Bar

Há cinco modos reais, todos compartilhados entre as duas filas e com contexto integrado/kiosk:

| Modo | Pergunta operacional | Composição |
| --- | --- | --- |
| Foco | Qual é a próxima ação? | Trabalho atual, próximos tickets, fila restante e acesso ao passe. |
| Fluxo | Onde o trabalho está acumulando? | Etapas legíveis, contagens e paginação por coluna. |
| Grade | O que preciso ler em paralelo? | Cartões adaptáveis com anatomia consistente e rolagem explícita. |
| Estações | Como está distribuído entre as praças? | Agrupamento por estação, preservando identidade e ações do ticket. |
| Passe | O trabalho deste pedido está pronto na fila carregada? | Agrupamento por pedido e praças do snapshot; distinção entre avisar, liberar e concluir no canal. |

Navegação de modos é separada de filtros de status. Praça, origem e recortes ativos continuam identificáveis. Som, pressão, conexão, histórico e configurações são instrumentação da operação; recebem agrupamento compacto, sem competir com o nome do item ou a próxima ação.

O snapshot do Passe contém os tickets fornecidos pelo endpoint da fila atual. Ele não prova sozinho a conclusão conjunta de Cozinha e Bar. Filtrar uma praça deve preservar os irmãos do mesmo pedido disponíveis nesse snapshot, inclusive pendentes fora do recorte; a autoridade para concluir permanece no backend. O redesenho não inventa dados da outra fila nem promete completude global a partir de uma visão parcial.

## Linguagem visual e movimento

- Manter Hanken Grotesk para leitura, Space Grotesk para títulos e JetBrains Mono para códigos/tempos. Não adicionar famílias ou dependências visuais.
- Preservar a identidade terracota do MaWall e os tokens de tema. Urgência, seleção, origem e confirmação são sinais distintos.
- Usar superfícies contínuas, bordas discretas e divisórias. Cartões existem para delimitar entidades operacionais, não para emoldurar cada controle.
- A área de clique continua compatível com operação por toque. Kiosk mantém alvos e tipografia maiores para leitura à distância.
- Movimento de ticket conserva identidade e posição. Atualização de relógio, polling, filtro e simples seleção não reanimam a fila.
- Entrada/saída, reorganização e abertura de contexto podem usar movimento breve. Não sobrepor outro motor de layout às animações existentes.
- Preservar `prefers-reduced-motion`, limpeza na desmontagem/aba oculta, desfazer e estado estabilizado.
- O código anterior não tinha limite global de oito animações: havia limites independentes e chegadas CSS fora do contador. Qualquer afirmação de orçamento unificado exige medição específica.

## Inventário funcional examinado

### Pedidos: o que entra, o que é decidido e o que sai

`OperationalDashboard` compõe a rota; `OrdersCenter` coordena consultas, seleção, criação, impressão e mutações. `OrdersToolbar`, `OrdersMetrics`, `OrdersList` e `OrderDetailPanel` apresentam esses estados. `StorefrontInbox` recebe compras que ainda não se tornaram um `Order`: o novo encaixe visual não funde suas fontes de dados com as da lista.

| Área | Conteúdo e comandos preservados | Limite operacional |
| --- | --- | --- |
| Acesso e consulta | Busca por mesa/produto/código; origem; status; mesa; hoje operacional/24 h/7 dias; atraso; ordenação; atualizar; paginação. | `order.view`; resumos têm escopo e atualidade próprios. Falha, cache, zero confirmado e loading permanecem distintos. |
| Fila de trabalho | Grupos por próxima ação, consulta suplementar de prontos, SLA, disputas, marcador de chegada e concluídos recolhíveis. | Pedido pronto continua alcançável; `DELIVERED` legado com parceiro em `DSP` não é falsamente encerrado. |
| Seleção e contexto | Abertura explícita, permanência durante polling, fechar, navegar para mesa/cozinha/bar/conta, erro associado ao pedido que o gerou. | A projeção da lista não substitui a consulta autoritativa do detalhe. |
| Criação | Salão, balcão, retirada e delivery; produtos, quantidades, observações e cliente; retorno entre etapas. | Permissões de criação/produto/delivery mantidas; revogação encerra o fluxo. |
| Impressão | Interruptor por aparelho, observação a partir da ativação, fila de prévias, impressão, proteção entre abas e estado do impressor da filial. | Permissões de documentos; fechar a prévia sem imprimir não registra sucesso. O aviso de ausência de impressor fica visível fora de Ferramentas. |
| Aceite e cancelamento | Aceitar, recusar, motivo local, motivos do parceiro, prazo, justificativa, estado solicitado/confirmado/recusado e reabertura autorizada. | `order.send_to_kitchen`/`order.item.cancel`; resultado do parceiro continua assíncrono. Agenda impede preparo prematuro. |
| Disputas e consumidor | Prazo, itens, aceitar/recusar, alternativas de reembolso/tempo quando fornecidas e decisão final. | Opções e limites vêm do evento e do backend; a disputa com menor prazo abre o pedido correspondente. |
| Preparação e expedição | Sinalizar pronto, reconhecer sinal já recebido, despachar frota própria, separar entrega física e conclusão no canal. | `order.notify_ready`/`delivery.dispatch`; estados terminais e regras de entregador continuam bloqueando comandos incompatíveis. |
| Entrega | Endereço, complemento, referência, instruções, código de coleta/porta, telefone, localizador, rastreamento, entregador e histórico. | Consultas logísticas e permissão `delivery.deliver` preservadas; terminalidade é reavaliada antes da ação. |
| Pagamento e leitura | Pré-pago/cobrar/indeterminado; troco; métodos; subtotal, taxas, benefícios e total; documento; todos os itens, modificadores e notas. | Estado financeiro persistido; desconhecido não vira pago nem zero. Títulos e divisórias substituem caixas, sem remover conteúdo. |
| Compras do link | Agora e agendados, contagens, cliente, pagamento/troco, itens, endereço, aceitar, recusar e tratar falhas. | `order.view` + `order.create`; consultas independentes. Compra paga pendente não desaparece ao filtrar Orders. |
| Avisos ao cliente | Link de WhatsApp com telefone normalizado e rastreamento quando há token e slug. | Abertura pelo operador; o redesenho não envia mensagens automaticamente. |
| Recebimento | Pausa de 15/30/60 minutos, prazo/motivo, retomar e estados de erro/busy. | `branch.manage`; prazo publicado pelo servidor. Pausado e Retomar permanecem visíveis. |

O resumo de filtros inclui também o recorte escolhido pelos indicadores de ação. Cada recorte pode ser removido separadamente; Limpar filtros restaura busca, origem, status, mesa, período, ordem, atraso e ação. Ferramentas e pausa mantêm os controles montados, respeitam teclado nativo, fecham com Escape/clique externo/saída de foco e devolvem foco ao acionador quando apropriado.

### Cozinha e Bar: ciclo do ticket e alcance de cada comando

`kdsQueueApi` é o adaptador único entre `/kitchen/tickets` e `/bar/tickets`. React Query, atualizações em tempo real e refetch alimentam o snapshot da fila. O contexto é vinculado a organização, filial e usuário; origem comercial e modalidade de atendimento são informações diferentes. Prioridade, prazo, alergia, alteração após envio e pressão têm sinais próprios. Alguns desses sinais são inferências locais: não equivalem a confirmação externa de segurança alimentar ou capacidade real da cozinha.

| Entrada/ação | Efeito observado no código | Proteção conservada |
| --- | --- | --- |
| Novo snapshot | Atualiza tickets, itens, praças, contagens, agrupamento, ranking e pressão. | Autoridade remota distingue pronto para operar, cache, falha, proibido e vazio confirmado. |
| Iniciar preparo | `PATCH /{kitchen\|bar}/tickets/:id/start`. | Permissão da fila e estado atual; busy evita repetição. |
| Concluir item | `PATCH /{kitchen\|bar}/tickets/:id/items/:itemId/ready`. | Ação por item continua distinta da conclusão de todo o ticket. |
| Marcar pronto | Janela de desfazer de 5 s; depois `PATCH .../:id/ready`. | Pendente persistido por fila/filial; restauração valida escopo e prazo. |
| Entregar/liberar | Janela de desfazer de 5 s; depois `PATCH .../:id/deliver`. | Sem ampliar alcance sobre parceiro, despacho ou entregador. A API continua validando a conclusão. |
| Avisar canal | Sinal de pronto por pedido, separado do comando de entrega. | `order.notify_ready`; duplicação/in-flight e sinal já recebido são tratados. |
| Trabalhar sem rede | Enfileiramento somente das transições suportadas pelo adaptador e pela autoridade da fila. | Estado pendente explícito, comandos idempotentes e validação de escopo/idade; não declarar dado salvo remotamente antes da confirmação. |
| Desfazer/reabrir contexto | Cancela pendente suportado; detalhe único acompanha ticket durante mudança de posição, página ou modo. | Desfazer não é promessa de revogar uma notificação já enviada a outro sistema. |

Nos cinco modos, permanecem filtros de status, praça, origem e sinalizadores; dentro de cada grupo de filtros extras há combinação por OR. Também continuam disponíveis som, volume, silenciar por 10 minutos, testar áudio, pressão explicada, conexão, histórico recente, atualizar, demonstração autorizada, modo dedicado/fullscreen, impressão permitida e avisos de descarte ou áudio bloqueado. Atalhos de modo 1–5, N, Espaço, F, S, R, ajuda e Escape respeitam campos, controles e diálogos.

Foco e Fluxo conservam fitting e paginação explícita: o ticket maior ou uma ação pendente não pode desaparecer para produzir uma grade aparentemente mais regular. Grade e Estações têm rolagem própria. Passe abre os detalhes reais de cada praça; selecionar uma praça no filtro escolhe os pedidos correspondentes, mas mantém as outras praças carregadas desses pedidos para não criar falsa conclusão. O motor de movimento existente passa a atender também Grade, Estações e Passe, com identidade por ticket/pedido e cancelamento ao mudar o contexto.

## Invariantes preservados

1. Dados de cobrança e status persistidos continuam sob autoridade do servidor.
2. Produzir, aprontar, entregar e concluir no parceiro continuam sendo ações distintas.
3. Um resumo incompleto oferece acesso explícito a todos os itens, notas e modificadores.
4. Toda entrada da fila permanece alcançável por rolagem, paginação ou mudança explícita de modo.
5. Campo editável, botão focado e diálogo conservam seus próprios eventos de teclado.
6. Mudança visual não amplia permissões nem permite novo comando em estado busy/remoto incompatível.
7. O detalhe aberto acompanha o snapshot atual e não fecha apenas porque seu cartão mudou de posição.
8. Desfazer não promete reverter ações externas já confirmadas.
9. Conteúdo em cache ou consulta indisponível não é apresentado como zero ou como informação atual.

## Plano de implementação e validação

| Fase | Trabalho | Critério |
| --- | --- | --- |
| Inventário | Componentes, comandos, estado e permissões de Pedidos e dos cinco modos KDS. | Mapeamento antes de mover controles. |
| Fundamentos | Tokens restritos às rotas operacionais; hierarquia, foco e movimento reduzido. | Nenhuma alteração visual involuntária em outras áreas. |
| Pedidos | Composição da rota, ferramentas, fila do link, recortes, lista e detalhe. | Todas as funções acessíveis; ganho mensurável de área útil. |
| KDS | Cabeçalho, navegação, cartões, cinco modos e contexto kiosk. | Cozinha/Bar equivalentes; ações, fila restante e instruções preservadas. |
| Comportamento | Contratos relevantes, testes de interação e regressões da auditoria anterior. | Nenhuma falha de seleção, permissão, foco, evento ou estado remoto. |
| Navegador | Comparação com artefato anterior identificado, filas preenchidas e estados adversos. | Sem cortes persistentes, alvos obstruídos, overflow horizontal ou erros JS nos casos medidos. |
| Qualidade | TypeScript, build, testes, lint, acessibilidade, tokens, i18n, segurança e budgets. | Evidência ligada ao candidato final; sem enfraquecer regras para aceitar a mudança. |

A matriz usa resoluções de 1024×768, 1280×640, 1366×768, 1440×900, 1920×1080 e 2560×1440, com cenários adicionais de zoom 125%/150%. Claro/escuro, movimento normal/reduzido, integrado/kiosk e barra lateral aberta/recolhida são combinados por risco para evitar multiplicar cenários redundantes. A matriz final e seus resultados devem ser registrados com as limitações das fixtures.

Metas de desenho, a verificar: em Pedidos sem pendências de entrada, iniciar lista/detalhe perto do topo (até aproximadamente 230 px em 1280×640), preservando pelo menos 340 px úteis de painel; em KDS, manter o cabeçalho compacto e usar a área restante para tickets. Pendências reais podem ocupar espaço adicional: o projeto não deve esconder trabalho urgente para satisfazer uma medida estética.

## Estado da execução

Implementação e validação em andamento. Esta seção será atualizada com arquivos, medições, capturas e resultados efetivamente obtidos. A autorização para redesenhar a interface não transforma essas metas em resultados já aprovados.
