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

Essas fontes orientam princípios, não um ranking objetivo de produtos nem a cópia de suas telas. A linguagem visual mantém a identidade amarela do garçom e a diferenciação operacional existente.

## Critérios de projeto

1. Uma ação principal por contexto, com motivo legível e consequências claras.
2. Uma mesa pode ter várias necessidades simultâneas; a fila não deve esconder chamado, entrega ou conta por escolher apenas um estado.
3. Tempo de espera só é apresentado como tal quando existe um evento identificável; idade do atendimento não é idade do prato pronto.
4. Permissões, propriedade do atendimento e bloqueios do servidor continuam governando a ação. Uma indicação visual não autoriza uma mutação.
5. Digitação, seleção e leitura continuam disponíveis durante operações assíncronas. Alterações na comanda são ordenadas, com estado pendente visível; envio não ultrapassa alterações em andamento.
6. Pagamento confirmado, atendimento encerrado e mesa pronta são estados diferentes. O fechamento pode deixar a mesa suja ou disponível conforme a regra da filial; a resposta do servidor decide a mensagem.
7. Saídas preservam o item anterior apenas como imagem inerte, sem conservar uma ação clicável depois da transição real.
8. Teclado virtual, áreas seguras, alvos de toque, conteúdo longo, pouca altura, temas claro/escuro e movimento reduzido fazem parte da validação.

## Achados confirmados e tratamento em andamento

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

## Validação e publicação

Pendentes nesta versão do documento: revisão integrada, testes completos, comparação visual, CI do candidato e publicação. Os resultados serão registrados com seus commits e limites; referências visuais não serão atualizadas para ocultar falhas de qualidade.
