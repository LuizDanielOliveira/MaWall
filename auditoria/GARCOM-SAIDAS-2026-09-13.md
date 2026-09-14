# Garçom e saídas operacionais — estudo, implementação e evidência

Estado: implementação e validação em andamento. Este documento não declara publicação.

## Escopo e ponto de partida

Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`. Base: `e66146c604456ee3230e8b46cba355f114c780f4`, PR #248 já publicado. Branch desta revisão: `codex/garcom-saidas-20260913`. Worktrees existentes preservados.

O pedido é tornar perceptível a saída de produtos/tickets nas telas Pedidos, Cozinha e Bar e melhorar integralmente o garçom, preservando o que funciona. A análise parte das 16 capturas fornecidas, do código e de execuções da interface. Os testes com dados controlados não equivalem a uma avaliação com operadores em um salão real.

## Referências e aplicação

- [Square: pedidos à mesa](https://squareup.com/help/us/en/article/8152-take-orders-tableside-with-square-for-restaurants-mobile-pos): manter contexto de mesa, revisão de itens e total durante o lançamento. Aplicação: catálogo estável e revisão da comanda acessível sem um painel que cresce a cada inclusão.
- [Toast: Send, Stay e Hold](https://support.toasttab.com/en/article/Differences-Between-the-Send-Stay-and-Hold-Buttons?lang=en_US): envio ao preparo e permanência na mesa são decisões distintas. Aplicação: preservar rodadas e confirmação canônica do envio; não criar um segundo pedido por um atraso visual.
- [NN/g: divulgação progressiva](https://www.nngroup.com/articles/progressive-disclosure/): reservar o primeiro nível às funções frequentes e apresentar detalhes secundários sob demanda. Aplicação: salão visível mais cedo, motivo da prioridade sem duplicação e histórico legível sob expansão.
- [Carbon: movimento](https://carbondesignsystem.com/elements/motion/overview/): movimento comunica mudança de estado. Aplicação: saída curta e perceptível, seguida pela reorganização espacial; cópias visuais sem interação, canceladas em movimento reduzido ou aba oculta.

Essas fontes orientam princípios, não um ranking objetivo de produtos nem a cópia de suas telas. A linguagem visual mantém o acento configurado pela filial, inclusive o amarelo das capturas fornecidas. O perfil sem acesso às configurações continua usando a política existente; não recebe uma permissão adicional apenas para mudar a cor.

## Critérios de projeto

1. Uma ação principal por contexto, com motivo legível e consequências claras.
2. Uma mesa pode ter várias necessidades simultâneas; a fila não deve esconder chamado, entrega ou conta por escolher apenas um estado.
3. Tempo de espera só é apresentado como tal quando existe um evento identificável; idade do atendimento não é idade do prato pronto.
4. Permissões, propriedade do atendimento e bloqueios do servidor continuam governando a ação. Uma indicação visual não autoriza uma mutação.
5. Digitação, seleção e leitura continuam disponíveis durante operações assíncronas. Alterações na comanda são ordenadas, com estado pendente visível; envio não ultrapassa alterações em andamento.
6. Pagamento confirmado, atendimento encerrado e mesa pronta são estados diferentes. O fechamento pode deixar a mesa suja ou disponível conforme a regra da filial; a resposta do servidor decide a mensagem.
7. Saídas preservam o item anterior apenas como imagem inerte, sem conservar uma ação clicável depois da transição real.
8. Teclado virtual, áreas seguras, alvos de toque, conteúdo longo, pouca altura, temas claro/escuro e movimento reduzido fazem parte da validação.

## Achados confirmados e correções

| Achado | Consequência | Tratamento |
| --- | --- | --- |
| Saída do último ticket desmonta a própria superfície | O estado vazio substitui a animação | Owner de saída persistente, incluindo todos os modos KDS |
| Orçamento de movimento consumido pelos vizinhos | A saída pode ser descartada | Prioridade para saídas; cópias inertes e duração limitada |
| Resolver único por mesa usado como fila completa | Uma necessidade esconde outra | Necessidades independentes com identidade e ordenação estáveis |
| Relógio não participa de dependências de memorização | Prioridades permanecem congeladas | Relógio compartilhado, visibilidade e dependências explícitas |
| Espera inferida pela abertura da sessão/primeiro pedido | Urgência calculada sobre horário errado | Eventos canônicos existentes; horário desconhecido explícito |
| Percentuais fixos de confiança | Aparência de precisão sem calibração | Motivos operacionais verificáveis |
| Chamados de outra pessoa no recorte próprio | A fila mistura responsabilidades | Regra explícita de propriedade e permissões |
| CTA de encerrar com rascunho/produção pendente | Ação que o backend recusa | Bloqueio explicado e caminho para resolver |
| Envio concorre com inclusão/quantidade online | Pedido enviado antes de todas as alterações | Fila de comandos e exclusão de envio/cancelamento |
| Escrita de recentes em armazenamento local pode lançar erro | Item persistido pode parecer que falhou | Atalho local opcional, sem alterar resultado da operação |
| Inclusão bloqueia todos os produtos | Latência de um item paralisa o catálogo | Estado por produto e execução serial das alterações |
| Rascunho expandido empurra o catálogo | O alvo se move sob o dedo | Revisão compacta, expansão explícita |
| Linha do tempo horizontal e métricas repetidas | Datas sobrepostas e pouca área útil | Histórico vertical e resumo financeiro conciso |
| “Mesa liberada” antes da limpeza | Mensagem conflita com o estado seguinte | Resultado de fechamento ligado ao estado canônico da mesa |
| Detalhe, conta e indicação usam caches diferentes | A tela mostra itens novos e recomenda uma ação antiga | Projeção operacional única com validação de sessão, mesa, tenant e filial |
| Recibo conserva o saldo do instante do pagamento | Outro aparelho quita a conta, mas a tela continua cobrando; nova dívida pode parecer quitada | Saldo e ação acompanham a conta atual; valor recebido e troco continuam históricos |
| Consulta de modificadores ocorre fora da fila de escrita | Envio pode ultrapassar a seleção iniciada | Enviar/cancelar aguardam a consulta, inclusive antes do próximo render |
| Duas mudanças de quantidade falham em sequência | A segunda falha restaura a primeira tentativa rejeitada | Revisões por intenção e retorno à quantidade confirmada ou persistida na fila |
| Sequência +, −, + repete o mesmo valor pretendido | Uma resposta antiga pode apagar uma intenção nova igual | Identidade de revisão distingue as intenções, independentemente do valor |
| Envio offline fica à frente de novas edições do mesmo rascunho | No replay, o envio fecha o pedido e a edição posterior pode virar dead-letter | Cerca derivada da fila persistida, mantida até a leitura canônica; bloqueia produto, quantidade, remoção e cancelamento inclusive após recarregar |
| Sucesso de um produto apaga erro de outro | O operador não sabe qual inclusão falhou | Erro por produto, repetição explícita e sucesso independente |
| Atualização genérica da conta usada como hora da solicitação | Histórico apresenta uma data que não corresponde ao evento | Horário somente do evento; sem evento, mostra o estado sem inventar uma data |
| Primeiro pedido escolhido pela posição no array | Marco cronológico muda quando a API reordena pedidos | Menor timestamp válido dos pedidos |

## Fluxo completo do garçom

| Momento | Interação principal | Informação e recuperação |
| --- | --- | --- |
| Entrada no salão | Ver a próxima ação e acessar mesas | Resumo compacto; busca; filtros próprios, de ação e disponibilidade; estados de erro e lista vazia distintos |
| Mesa livre | Abrir atendimento com número de pessoas | Contexto da mesa, capacidade e cliente opcional preservados; abertura continua autorizada pelo servidor |
| Atendimento sem pedido | Iniciar uma rodada | Identidade da sessão corrente e capacidade de criar pedido verificadas |
| Lançamento | Buscar, filtrar e adicionar produtos | Busca tolera acentos; seleção de opções preservada; um produto lento não bloqueia inclusões independentes |
| Revisão | Expandir a comanda quando necessário | Quantidade, remoção, observações, modificadores, total e cancelamento continuam acessíveis |
| Envio | Confirmar preparo após alterações terminarem | Uma fila serial impede ultrapassagem e envio duplicado; segunda rodada funciona sem sair da tela |
| Produção | Acompanhar os itens | Estado agregado atrasado não deve contradizer itens/tickets canônicos; observação é diferente de comando executável |
| Prato pronto | Confirmar entrega | Pendência de entrega e chamado podem coexistir; navegar não executa a ação automaticamente |
| Solicitação de conta | Resolver dependências e solicitar fechamento | Rascunho/produção ativos permanecem explicados; valores omitidos por permissão não aparecem como conta inexistente |
| Recebimento | Registrar total/parcial e forma de pagamento | Métodos, divisão, Pix, maquininha, caixa/carteira e idempotência existentes preservados; confirmação financeira continua no backend |
| Comprovante | Mostrar pagamento confirmado e saldo atual | Outro pagamento ou nova cobrança atualiza o próximo passo; dinheiro recebido, crédito aplicado e troco não são recalculados a partir do formulário |
| Saída dos clientes | Encerrar atendimento com confirmação | A conta e a sessão precisam estar aptas; uma resposta perdida pode ser reconciliada por leitura canônica |
| Limpeza | Confirmar mesa limpa quando necessário | DIRTY e AVAILABLE vêm do servidor conforme configuração; pagamento não equivale a limpeza |
| Exceções | Inspecionar, transferir, desbloquear e recuperar | Ações secundárias e permissões existentes mantidas; dados ambíguos não autorizam abrir ou encerrar outra sessão |

### Política de prioridades

Uma mesa pode produzir várias necessidades, cada uma com identidade estável. A fila completa preserva essas necessidades; a mesa oferece uma ação principal. A navegação ao detalhe leva a necessidade escolhida para que “Atender chamado” não vire outra ação ao abrir a tela. Se a necessidade já foi resolvida, a tela recalcula uma alternativa segura.

A ordenação separa comandos executáveis, acompanhamento permitido e bloqueios. Dentro desses grupos, combina gravidade operacional com envelhecimento verificável: `gravidade × 30 + floor(minutos conhecidos / 5)`, seguido por espera, ordem fixa do estado, código e ID da mesa. Isso permite que uma pendência antiga suba sem números aleatórios de confiança. Trata-se de uma regra determinística, não de probabilidade, previsão ou estudo estatístico de SLA.

Prontidão usa timestamps válidos dos itens/tickets ainda prontos; produção usa criação do ticket ou envio; rascunho usa sua criação. Chamado, pagamento e limpeza sem horário canônico permanecem sem espera inventada. Por isso não há promessa universal de ausência de starvation. A idade do atendimento, quando apresentada, é identificada separadamente.

O relógio atualiza as dependências da fila a cada 30 segundos e pausa com a aba oculta. A consulta de mesas também repara perdas de realtime a cada 30 segundos enquanto visível e ao reconectar. São funções diferentes: atualizar o relógio não dispara uma requisição. Falhas de rede continuam limitando a atualidade dos dados.

### Coerência entre dados e comandos

O detalhe seleciona uma projeção única para itens, conta, motivo e ação. Detalhes de outra sessão, mesa, tenant ou filial são rejeitados; um detalhe terminal recente não pode ser reaberto por uma resposta de conta. `dataUpdatedAt` indica recebimento no cache local, não versão transacional do servidor. Respostas concorrentes ainda podem refletir instantes distintos; a mutação continua sujeita às releituras e locks do backend.

A fila de rascunho serializa inclusão, quantidade, cancelamento e envio. A interface mantém intenções recentes enquanto há escrita pendente e retorna ao valor confirmado quando a última intenção falha. Falha de armazenamento dos atalhos recentes não converte inclusão confirmada em erro. Esse tratamento não muda a política de segurança da fila offline: criar um pedido novo sem ID e sem rede não recebe um sucesso fictício.

## Movimento nas telas operacionais

| Superfície | Comportamento |
| --- | --- |
| Pedidos | A linha que deixa um grupo operacional para os concluídos recolhidos mantém uma cópia visual durante a saída, inclusive quando era a última |
| Grade | Ticket que sai da grade tem transição de saída antes de desaparecer visualmente |
| Fluxo | Saída e reorganização preservam a leitura das colunas |
| Foco | A saída funciona mesmo quando a tela inteira passa para o estado vazio |
| Passe | A entrega de um pedido/ticket não desmonta a transição antes de ela começar |
| Estações | O agrupamento mantém a mesma política de saída e limite de movimento |
| Item que permanece | Marcar pronto dá confirmação finita sem esconder instruções ou outros itens ainda em produção |

A cópia de saída dura **360 ms**, não participa do layout e é inerte: sem foco, links, IDs duplicados ou ações. A aplicação já pode receber a resposta e exibir seu estado real; a rede não aguarda a animação. A saída tem prioridade sobre o deslocamento de vizinhos no orçamento de **oito animações simultâneas**. Conclusões que permanecem na tela recebem **240 ms** de feedback, sem interferir no deslocamento em andamento. Eventos, timers e cópias são encerrados ao terminar, desmontar ou mudar o contexto.

Movimento reduzido evita as cópias animadas; aba oculta, troca de layout, rolagem e novos gestos encerram a transição anterior. A janela existente de **cinco segundos para desfazer** continua preservada. Filtro ou refetch isolado não devem fingir que um produto foi concluído.

## Evidência disponível no candidato

Candidato visual local: `cfd12947e6f9004c4649420c4c470de125ee50df`. O `dist` imutável usado na matriz final tem SHA-256 `8f2ba98ac3d53074c3444520b98897b33677e2b6aebd3dfb84bd22d742933534`. A revisão independente acrescentou em `cb1282d7` a cerca do envio offline descrita acima; ela não muda os layouts capturados. O CI oficial fica vinculado ao HEAD completo posterior, que também contém as sondas, evidências e o gatilho de publicação. PR: [#249](https://github.com/LuizDanielOliveira/MaWall/pull/249), aberta inicialmente em rascunho.

- Suíte frontend completa, já incluindo as sondas e a cerca offline: **2.380/2.380**, zero falhas, cancelamentos ou skips.
- Comandos de pedido: **12 testes montados** com React/React Query reais, mais **5 testes do serializador**. Respostas HTTP/domain são controladas. O caso novo cobre envio enfileirado, DOM anterior ao próximo paint, remount sem recibo, falha transitória de leitura, reconciliação e segunda rodada.
- Checkout: **8 testes montados** novos, incluindo saldo concorrente, confirmação, DIRTY/AVAILABLE, falha de resposta após fechamento e permissões.
- Prioridades/projeção: **32 cenários funcionais**; interfaces salão/detalhe/fila: **10 testes montados**.
- API: typecheck, compilação Nest e **5/5 testes de TablesService**, incluindo leitura com/sem acesso à conta.
- Gates estáticos de isolamento, escopo tenant, deploy, operações, acessibilidade, design, tokens e idiomas: aprovados sem alterar tolerâncias ou baselines.
- Contratos das sondas de navegador: **57/57**; quality real focado **2/2** e jornada real de **12 passos + quatro estados vazios**, repetida em português e inglês.
- Movimento operacional em navegador: **30/30 cenários**, com 13 saídas observadas antes/durante/depois, todos os modos Cozinha/Bar, Pedidos, último ticket, desfazer, rajada, movimento reduzido e cancelamento. O pacote versionado está em [`assets/garcom-saidas-2026-09-13/motion`](assets/garcom-saidas-2026-09-13/motion/README.md).
- Garçom em navegador: **50 estados + 12 catálogos**, dois smokes finais de rascunho e dois de atualização financeira; zero erro, overflow horizontal, colisão nos grupos medidos ou controle habilitado inalcançável. O pacote versionado está em [`assets/garcom-saidas-2026-09-13/waiter`](assets/garcom-saidas-2026-09-13/waiter/README.md).

A linha de base do navegador contém 50 casos estáticos (seis larguras de 320 a 1024 px, dois temas e controles de perfil), jornadas e estresses. No cenário de salão com pendências, a primeira mesa começava entre 852 e 896 px nos quatro telefones; nenhuma aparecia inteira antes da navegação inferior. Dezesseis casos de detalhe apresentavam colisões de texto no histórico. Não houve overflow horizontal nessa linha de base. Os números descrevem os dados controlados usados na comparação, não toda operação possível.

Foi reproduzido no artefato anterior: item persistido com falso erro quando o armazenamento de recentes falha; segundo produto bloqueado por inclusão lenta; comprovante conservando R$ 122,00 apesar de receber respostas com saldo zero e depois R$ 50,00. No candidato, oito estresses preservaram produtos independentes utilizáveis e pico de uma escrita, e as duas releituras financeiras finais trocaram corretamente a ação para saldo zero e depois para R$ 50,00.

Na matriz final, a primeira mesa caiu de 860,1 para 507,6 px em 390×844, expondo duas mesas completas antes da navegação inferior; em 430×932, quatro; em 768×1024, oito. Em 320×740 caiu de 896 para 599,9 px, mas o cenário com aviso de realtime ainda não comporta uma mesa inteira sem rolagem. Nenhum aviso foi escondido para melhorar a medição. O catálogo foi medido com e sem imagem, nomes longos, indisponibilidade e alvos de 44 px.

As provas locais usam Chrome 153 no Windows e HTTP controlado. Elas não certificam concorrência real de banco, processador de pagamentos, impressão, socket entre aparelhos, Safari/iOS ou produção. Esses limites estão descritos nos dois pacotes, junto dos hashes, fontes de reprodução e proveniência.

## Validação e publicação

O gate local completo executou **46/46 etapas** em `ad05e9a4`, com Node 22.23.1: 7.166 testes da API, 2.380 do frontend e 524 da vitrine. Os contratos de release também tiveram corrigidas dependências acidentais de CRLF, URLs `file:` e caminhos Windows, sem enfraquecer as verificações de SHA, manifestos ou conteúdo sensível.

No [CI 34806856968](https://github.com/LuizDanielOliveira/MaWall/actions/runs/34806856968), o candidato `7e96cf3e50ef69b076a7bdaafaefbd2c504f2a1a` passou em Static, Full e nos oito shards: **356 casos Linux sem falhas de qualidade**. O workflow Security também passou. A suíte Full inclui banco real, integração, E2E, Kafka, Redis e verificações de navegador. Os testes dependentes de dist inexistente são explicitamente pulados no início do CI (um frontend e três da vitrine); o gate local acima executou esses testes após as compilações.

Essa rodada ainda não ficou completamente verde: o agregado detectou 48 referências estruturais anteriores ao redesenho do Garçom e uma variação de IDs das abas da Cozinha. O contador de chamados, anteriormente com contraste 4,36:1 no tema claro, foi corrigido usando o token existente de texto de alerta. A revisão local do artefato Linux exato mediu 6,21:1 no claro e 7,84:1 no escuro, além de repetir salão, prioridades, detalhe, revisão do pedido e atualização financeira sem overflow, colisões ou controles habilitados inalcançáveis nos grupos medidos.

Os seis IDs da Cozinha são derivados de `useId()`: o mesmo caso havia produzido `_r_8_` e passou a produzir `_r_4_`, embora entre as duas versões só tivesse mudado o CSS do Garçom. Os outros onze casos da Cozinha mantiveram `_r_8_`. A referência da Cozinha não deve ser substituída por esse prefixo incidental. A comparação precisa reconhecer apenas a identidade semântica do conjunto completo de abas/painel KDS, conservando estilos, geometria, sufixos e auditoria dos vínculos ARIA reais; os IDs brutos permanecem na evidência.

A [revisão do artefato oficial](assets/garcom-saidas-2026-09-13/release-review/README.md) registra onze cenários repetidos, seis capturas inspecionadas, a origem exata do build e a proposta restrita das referências. As imagens foram capturadas no Windows servindo o artefato Linux validado; não são apresentadas como screenshots do runner Linux.

Somente as 48 entradas esperadas do Garçom podem ser atualizadas a partir dos artefatos oficiais, preservando as outras 308 entradas e os metadados. A aceitação exige uma nova rodada Linux completa no commit final, com zero falha no agregado. Referências não são produzidas pelas capturas Windows e tolerâncias visuais não são ampliadas.

Depois do merge normal, a publicação exige que **sete serviços** — Web, vitrine, API, worker crítico, Kafka consumer, analytics e outbound — exponham o SHA do merge. Cada deployment precisa estar `SUCCESS`, com réplica `RUNNING`, prontidão saudável e fingerprints de configuração compatíveis. A árvore do merge precisa corresponder à do candidato validado. Smoke público, cabeçalhos, identidade estrita da frota e ZAP passivo são provas separadas do CI do PR. Este documento ainda não declara essa publicação.

`Program Truth` permanece desatualizado (em `ad05e9a4`, 98 commits de distância e oito dias). Não há afirmação de `release:verify`, REL-00, certificação Safari/iOS, impressoras ou processadores financeiros. Esses limites não são convertidos em aprovação por checks locais ou screenshots.
