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
| Marcar pronto | Janela de desfazer de até 5 s; depois `PATCH .../:id/ready`. Ao desmontar o quadro, os pendentes são enviados e a janela pode terminar antes. | Pendente persistido por fila/filial; restauração valida escopo e prazo. |
| Entregar/liberar | Janela de desfazer de até 5 s; depois `PATCH .../:id/deliver`. A saída do quadro pode antecipar esse envio. | Sem ampliar alcance sobre parceiro, despacho ou entregador. A API continua validando a conclusão. |
| Avisar canal | Solicitação de pronto por pedido, separada do comando de entrega. | `order.notify_ready`; bloqueio durante o envio e trava local após a solicitação. HTTP 202 significa enfileiramento, não confirmação do parceiro; o conjunto local é reiniciado na montagem. |
| Trabalhar sem rede | Enfileiramento somente das transições suportadas pelo adaptador e pela autoridade da fila. | Estado pendente explícito, comandos idempotentes e validação de escopo/idade; não declarar dado salvo remotamente antes da confirmação. |
| Desfazer/reabrir contexto | Cancela pendente suportado; detalhe único acompanha ticket durante mudança de posição, página ou modo. | Desfazer não é promessa de revogar uma notificação já enviada a outro sistema. |

Nos cinco modos, permanecem filtros de status, praça, origem e sinalizadores; dentro de cada grupo de filtros extras há combinação por OR. Também continuam disponíveis som, volume, silenciar por 10 minutos, testar áudio, pressão explicada, conexão, histórico recente, atualizar, demonstração autorizada, modo dedicado/fullscreen, impressão permitida e avisos de descarte ou áudio bloqueado. Os atalhos de praça 1–5, N, Espaço, F, S, R, ajuda e Escape respeitam campos, controles e diálogos; a praça fixa impede a troca por atalho. A navegação de modos usa abas com setas, Home e End.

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

## Implementação e evidência

O código da interface validado está em `ba20f9f1a63b063b7f313b8db9787d07bb05ffd6`, no checkout e branch indicados no início. Nenhuma dependência, fonte tipográfica, contrato de API, migration ou regra financeira foi adicionada pelo redesenho. As mudanças estão nos componentes de Pedidos/Storefront, no KDS, nas duas traduções e no CSS restrito ao espaço operacional. A aplicação conserva os estados remotos e as permissões existentes. Commits posteriores que apenas registram documentação, evidência e referências estruturais devem ser confirmados pelo CI completo antes do merge.

O [pacote de evidência](assets/operacao-ui-2026-09-13/README.md) contém capturas selecionadas, matrizes, identidades dos builds, vereditos e reprodução. As imagens usam dados sintéticos congelados e as rotas reais do build. Nenhum clique desses testes criou pedido, pausou uma loja real ou avisou um parceiro.

### Ganho de espaço e leitura

Em Pedidos, no cenário preenchido de 1280×640, a comparação com a base aprovada mostrou:

| Medida | Antes | Redesenho |
| --- | ---: | ---: |
| Início da área de lista/detalhe | 389,22 px | 208,59 px |
| Altura da área de lista/detalhe | 188 px | 394 px |
| Altura da barra de ferramentas | 70 px | 44 px |
| Altura do leitor selecionado no redesenho | — | 382 px |

A área de trabalho ganhou 206 px de altura, aproximadamente 110%, sem rolagem externa nesse cenário. O ganho vem da composição, não de ocultar pendências. Nos casos com compra do link já paga e aguardando revisão, a página pode precisar de rolagem adicional em 1280×640; os comandos continuam alcançáveis. Rolagem vertical necessária não é tratada como defeito de transbordamento horizontal.

No Foco dedicado de 1024×768, a revisão encontrou uma segunda linha vazia herdada da cascata CSS. A correção declara uma linha para a composição de duas colunas: o cartão AGORA passa de 204,03 para 432,67 px, mostra o item antes resumido em “+1” e recupera A seguir. Ticket selecionado e Passe são preservados. O ajuste foi confirmado também ao redimensionar 1024 → 1366 → 1024, nas duas aparências e modos.

O limite atual do produto permanece explícito: abaixo de 768 px, `SmallScreenGate` bloqueia o painel operacional. Os casos de 640 px comprovam o aviso existente, não um KDS utilizável nessa largura. Em 768 px integrado há rolagem da página; não se afirma que toda a operação fica acima da dobra. A matriz principal prioriza os monitores solicitados.

Capturas de referência e do build final, com dados sintéticos:

| Tela | Evidência |
| --- | --- |
| Pedidos 1280×640 | [Antes](assets/operacao-ui-2026-09-13/screenshots/orders-1280-before-detail.png) · [Depois](assets/operacao-ui-2026-09-13/screenshots/orders-1280-after-detail.png) |
| Filtros em janelas compactas | [768 px](assets/operacao-ui-2026-09-13/screenshots/orders-filters-768-light.png) · [1024 px](assets/operacao-ui-2026-09-13/screenshots/orders-filters-1024-light.png) |
| Bar, Grade dedicada escura | [Antes](assets/operacao-ui-2026-09-13/screenshots/bar-grid-kiosk-dark-before.png) · [Depois](assets/operacao-ui-2026-09-13/screenshots/bar-grid-kiosk-dark-after.png) |
| Cozinha, Foco | [1024×768 escuro](assets/operacao-ui-2026-09-13/screenshots/kitchen-focus-1024-dark.png) · [1366×768 claro](assets/operacao-ui-2026-09-13/screenshots/kitchen-focus-1366-light.png) |
| Cozinha, Fluxo | [1366×768 escuro](assets/operacao-ui-2026-09-13/screenshots/kitchen-flow-1366-dark.png) · [Espaço equivalente a 150%](assets/operacao-ui-2026-09-13/screenshots/kitchen-flow-equivalent-150-dark.png) |
| Cozinha, Passe | [1366×768 claro](assets/operacao-ui-2026-09-13/screenshots/kitchen-pass-1366-light.png) |

### Problemas encontrados e corrigidos na revisão

| Achado | Consequência | Correção |
| --- | --- | --- |
| Filtros atrás do leitor fixo | Painel visível com controles obstruídos. | Ordem de camadas do cabeçalho abaixo dos modais e acima do leitor; clique e teclado verificados. |
| Praça fixa sem tickets mostrava Todas as estações | Identidade do filtro ficava incorreta no estado vazio. | Opção da praça efetiva preservada mesmo sem resultados, incluindo chegada e saída de tickets. |
| Texto do botão do Bar em tema escuro | Contraste insuficiente na nova cor violeta. | Cor de texto apropriada; branco sobre `#6f55c8` tem razão aproximada de 5,51:1. |
| Prioridade colidia com relógio na Grade estreita | Dois sinais operacionais disputavam o mesmo espaço. | Quebra independente de badges e bloco próprio para relógio/prazo. |
| Botão Liberar excedia o cartão do Passe | Comando parcialmente cortado. | Rodapé adaptável, estado em linha própria e ação com largura limitada pelo cartão. |
| Nomes longos de praça/itens excediam o Passe | Prévia invadia cartões vizinhos. | Colunas que podem encolher, prévia limitada e detalhe completo acessível. |
| Portal do modo dedicado sem escopo de tema | Tema escuro com fundo/superfícies incorretos. | Mesmo escopo oficial de tokens usado pelos outros portais; cores computadas verificadas. |
| Código interno com dois sinais `#` | Identificador aparecia como `##B-C4DA68`. | Prefixo apresentado uma vez, com seleção e código interno preservados. |
| Giro infinito e pulso declarativo no Passe | Movimento em repouso/aba oculta e pulso em remontagens. | Indicador de preparo estático; eventos continuam animados pelo motor existente. |
| Linha vazia em Foco 1024 | Item principal escondido apesar do espaço disponível. | Correção da cascata de linhas, sem modificar ranking, fitting ou proteção de seleção. |
| Aviso offline claro em Cozinha/Bar | Texto com contraste de 4,364:1, abaixo do mínimo de 4,5:1. | Token de perigo forte no aviso; razão calculada de 6,21:1 no claro e 7,84:1 no escuro. |
| Contagens assíncronas deslocavam a barra de Pedidos | Em 1024 px, a chegada dos totais empurrava ações para outra linha; CLS de aproximadamente 0,138 no CI. | Grade explícita de duas linhas entre 761 e 1100 px, mantendo busca/origens e comandos em posições estáveis. |
| Filtros fora da janela na composição compacta | A ancoragem pela direita deixava parte do painel fora da borda esquerda. | Ancoragem pelo início no mesmo intervalo; Ferramentas conserva alinhamento à direita. |

Os primeiros defeitos da nova composição foram corrigidos antes de sua aprovação visual. Portal, conteúdo longo, prefixo e comportamento de Foco também tinham manifestações na base anterior. A classificação e as contraprovas estão no pacote de evidência; um teste concluído não foi usado para ignorar um defeito visível.

O CI diagnóstico `34768743924`, sobre `ae16ace2`, passou na suíte estática, de banco e integração, mas reprovou 14 dos 356 casos de navegador: 12 por contraste do aviso offline e dois por CLS de Pedidos em 1024×768. Essas reprovações eram defeitos reais de qualidade, anteriores à comparação estrutural; não se atualizou referência para aceitá-las. A prova de carregamento mostrou que as contagens assíncronas aumentavam a largura das origens e deslocavam os comandos. Uma primeira tentativa de reservar apenas a largura das ações ainda criava uma terceira linha em 768 px e foi descartada. A grade de duas linhas resolveu a causa; em seguida, a prova de cliques descobriu e corrigiu a ancoragem do painel de Filtros.

### Validação local concluída

| Verificação | Resultado e alcance |
| --- | --- |
| Build web | Passou com TypeScript e bundle de produção; Node 22.23.1 / pnpm 11.9.0. |
| Suíte web | 2.256 testes passaram, zero falhas ou testes pulados. |
| Lint web | Passou; orçamento existente de dependências de hooks em 36/39. |
| Gates locais | Bundle, segurança, exposição de segredos, acessibilidade estrutural, design, tokens, i18n e orçamento de integração: oito passaram. |
| Movimento no navegador | Seis cenários separados: Grade, Estações e Passe × movimento normal/reduzido. Todos passaram no build `ba20f9f1`. |
| Controles funcionais | Filtros reais, resumo/limpeza de recorte, impressão e aviso fora de Ferramentas, retomada, código interno, detalhe de nove itens e retorno de foco verificados com respostas simuladas. |
| Qualidade inicial e menus compactos | Gate oficial filtrado: seis casos de Pedidos/Cozinha/Bar em 1024 px × temas passaram, incluindo contraste e CLS. Seis sondas adicionais em 768/1024/1100 px × temas passaram, com CLS máximo de 0,006879 e cliques reais de ordenação/atraso, Escape e Ferramentas. |

O build local foi gerado em `2026-09-13T17:08:54.852Z`, com `configFingerprint=sha256:76746c4a1b36a66b`. A cópia imutável usada no navegador tem SHA256 `14a9766ac9a1992862f694747d04c0e6089cb633a023658936d3ededde7f6337`. A referência é o artefato oficial do CI de `5144af0d`, cuja árvore Git é idêntica ao merge `319d7fb9`; seus bytes foram verificados antes da comparação.

O gate de tamanho mediu JavaScript inicial em 157,72 KiB gzip, abaixo do teto existente de 165 KiB, e CSS global em 65,88/70 KiB. A estimativa de transferência de scripts por rota, em Brotli com overhead de cabeçalhos, ficou em 359,61/400 KiB para Pedidos e 357,73/400 KiB para Cozinha/Bar. São medidas do bundle, não promessas de latência, FPS ou desempenho em hardware de cozinha.

Na prova dinâmica, refetch idêntico e filtros não criam novos movimentos, não há IDs duplicados e os cartões estabilizam. Nos três casos de movimento normal havia animação ativa antes da troca nativa de aba; depois de `document.hidden=true`, os efeitos observados foram cancelados. Movimento reduzido não mantém efeitos acima de 1 ms. Esses resultados não constituem medição de FPS ou um teto global de oito efeitos simultâneos.

A repetição final dos 100 casos estáticos terminou em `2026-09-13T17:19:04.179Z`, no mesmo build `ba20f9f1`: zero erros do instrumento ou de execução, geometria instável, transbordamento horizontal ou controles inalcançáveis após rolagem. As sondas dos 76 casos KDS renderizados não encontraram botões/links ultrapassando cartões nem colisões entre cabeçalho e relógio. As 19 seleções de Pedidos permaneceram coerentes; os diálogos KDS exercitados conservaram navegação e fechamento. Esses 100 casos, os seis dinâmicos e as provas de qualidade inicial são conjuntos separados, com matrizes e vereditos próprios. O resultado anterior de `cb9e6e94` se limitava aos critérios estáticos/dinâmicos então medidos e não certificava contraste ou CLS inicial.

### Limites e publicação

O CI oficial de 356 casos usa as filas de Pedidos/Cozinha/Bar vazias e exercita principalmente a estrutura dessas rotas, além das interações de Pedidos previstas na fixture. Ele não substitui a matriz adicional de filas preenchidas.

No [run `34770383932`](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34770383932), fonte `65df4d0fb2013c1954ae42a07ed635429274f44a`, passaram a suíte completa, o check estático, o build exato e os oito shards: 356 casos sem falha de qualidade. O agregador reprovou somente as 36 assinaturas estruturais das três telas redesenhadas (três rotas × seis larguras × dois temas). Portanto, esse run é um diagnóstico concluído com falha estrutural; não é apresentado como CI verde do candidato final.

O [pacote da revisão de referências](assets/operacao-ui-ci-2026-09-13/README.md) registra o artifact `10321923946`, o manifesto GO reconstruído e os 385 arquivos do runtime verificados byte a byte. O SHA256 do runtime é `0fb2d6e4d88a719fd05a758f97605ca111355fd5cb7c6253c70ed611bfc3168a`. O navegador oficial foi Chrome `152.0.7977.82` em Linux. Esse CI conserva hashes das capturas, mas não publica seus PNGs.

Para revisão visual, o mesmo runtime identificado foi renderizado no Chrome `153.0.8010.36` do Windows: 12 capturas de Pedidos/Cozinha/Bar em 1024×768 e 1366×768, nos dois temas, com filas vazias e menus fechados. Todas foram inspecionadas; as sondas não encontraram erro, sobreposição aberta, instabilidade ou transbordamento de documento. Essas imagens são explicitamente identificadas como renderização Windows de um artefato gerado em Linux, e não como capturas publicadas pelo runner Linux.

Foram atualizadas somente as 36 entradas originalmente reprovadas. As outras 320 entradas, metadados e tolerâncias ficaram idênticos. O replay das 356 medições oficiais contra as referências efetivamente aplicadas terminou sem divergência estrutural. A contagem estrutural de controles é uma assinatura do instrumento, não uma afirmação sobre alvos simultaneamente acionáveis: o instrumento herdado também pode contar descendentes de um `details` fechado; os menus foram exercitados separadamente com visibilidade e clique reais.

A fonte da referência é `65df4d0f`; o ajuste posterior `ba20f9f1` ancora o popover de Filtros no intervalo compacto e foi validado separadamente com o painel aberto. A matriz oficial de referência não abre esse popover. O candidato que reúne esse ajuste, as referências e a documentação ainda deve passar em um novo CI completo antes do merge. Nenhuma política, fixture oficial, workflow ou limite de qualidade foi flexibilizado.

A matriz local usa Chrome real no Windows, com autenticação e respostas HTTP simuladas. Ela cobre geometria, oclusão, navegação, estados e movimento; não comprova impressão física, socket real, carga, concorrência do backend ou operação do parceiro. A revisão visual humana se concentra nas amostras representativas; não há alegação de revisão manual de cada pixel, leitor de tela ou dispositivos físicos. O zoom é espaço CSS equivalente com DPR correspondente, não o comando nativo de zoom do navegador.

O estado de merge, os checks do candidato e a publicação são registrados separadamente no [PR #248](https://github.com/LuizDanielOliveira/MaWall/pull/248). A verificação de produção deve identificar o commit servido em `/version.json` e confirmar `/healthz` e `/api/health/ready`; build e testes locais, isoladamente, não comprovam publicação.
