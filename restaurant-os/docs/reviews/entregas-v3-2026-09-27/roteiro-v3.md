# MaWall — V3: corrigir a cadeia inteira e elevar o portal do entregador

**Roteiro de execução para o Claude Code · 27/09/2026**  
**Repositório:** `LuizDanielOliveira/MaWall` · **workspace:** `restaurant-os`  
**Base da revisão:** `93831da3205cd30edcda1a34da87cbbedac19b73` (`main`, reconferida em 27/09/2026).

## Mandato

**Escopo verificável:** 24 seções de execução, 100 cenários adicionais V3 e 130 cenários herdados V2. São critérios a implementar/verificar, não uma contagem de testes aprovados.

INVESTIGUE, CORRIJA, IMPLEMENTE, INTEGRE e TESTE os requisitos deste documento no código real. Não entregue somente outra auditoria, um plano, componentes demonstrativos ou uma interface sem os consumidores conectados. A V2 já existe: preserve o que está correto e feche as lacunas. Não volte à versão anterior nem refaça todo o módulo.

A decisão de produto permanece: **o funcionário autorizado despacha e recolhe uma vez por corrida no caminho normal; o motoboy realiza as entregas; o sistema propaga os fatos.** Não reintroduza baixa por parada, confirmação redundante de retorno ou redigitação de valores conhecidos. As exceções exigem atenção apenas quando realmente existem.

Esta V3 é autossuficiente para a próxima implementação. Os critérios herdados da V2 estão no Anexo B como regressão e obrigação de fechamento, não como ordem para reconstruir funcionalidades que já passaram. As especificações desta V3 prevalecem onde esclarecem ambiguidades da V2. A matriz antiga do repositório é evidência a verificar, não autorização para declarar concluído o que ainda não funciona de ponta a ponta.

**Prioridade:** verdade operacional e autorização → consistência entre consumidores → continuidade e resposta da interface → usabilidade → acabamento → inteligência. Design, animações e desempenho continuam obrigatórios; não são desculpa para adiar correções de domínio, nem tarefas opcionais para o final.

O usuário autorizou a preparação deste roteiro de correção. Execute em branch/ambiente isolado conforme as permissões da sessão. **Não faça merge, push em `main`, deploy, migração em produção, cobrança, estorno real ou contratação de entregador externo sem autorização específica.** Uma autorização histórica de outro PR não se transfere automaticamente para esta execução.

---

## 1. Partida: conferir a base, preservar o trabalho e produzir uma referência verificável

Leia as instruções existentes (`CLAUDE.md`, `AGENTS.md` e equivalentes), scripts do workspace, arquitetura, inventários de rotas/permissões e contratos de domínio. Confirme versões instaladas, runners e ambientes disponíveis. Não invente comandos do projeto. Não troque a stack do portal nem adicione bibliotecas grandes por preferência pessoal.

Confira branch, SHA, alterações locais e origem do trabalho. Preserve alterações de terceiros. Não use limpeza destrutiva, `reset --hard`, force-push, atualização indiscriminada de snapshots, aumento de orçamento ou desativação de gates para conseguir um resultado verde. Inspecione variáveis só quando necessário; não transcreva segredos, tokens de portal, dados de clientes ou URLs assinadas nos relatórios.

A base pode ter avançado depois de `93831da`. Revalide os achados contra o HEAD disponível. Classifique separadamente: confirmado no código; reproduzido em teste; hipótese não reproduzida; corrigido antes desta execução; fora do alcance do ambiente. Não transforme um risco de concorrência apontado pela revisão em um incidente de produção inventado.

Leia especialmente os documentos em `docs/reviews/entregas-v2-2026-09-26/`: checklist, matriz, revisão transversal, arquitetura da corrida, Sinapse e benchmarks. Os resultados anteriores são relatados pela execução anterior, não testes que você acabou de executar. Referências de partida: [R01–R10], no fim.

Crie um diretório de revisão V3 compatível com o padrão do projeto, contendo ao menos `execucao.md`, `rastreabilidade.md`, `criterios.json`, `performance.md` e `retomada.md`. Pode reaproveitar equivalentes existentes. Registre por requisito: caminho real, decisão, implementação, consumidores, testes, evidência, aprovação e bloqueio. Não produza dezenas de documentos sem necessidade.

Antes de redesenhar, capture a central e o portal atuais com fixtures, ambos os temas e os mesmos aparelhos/perfis que serão comparados depois. O baseline de performance deve usar build de produção em ambiente isolado. Capture também uma corrida normal completa e uma com pagamento/ocorrência; telas vazias não são a referência suficiente.

## 2. Mapa das correções: não confundir implementação parcial com requisito atendido

Os pontos abaixo são o escopo obrigatório. A coluna de partida descreve o recorte da revisão, não substitui investigação da causa atual.

| Frente | Partida da revisão | Correção/fechamento exigido |
|---|---|---|
| Entrega física → pedido/estoque | No caminho lido, `reportDelivered` muda a entrega, enquanto conclusão do pedido público e `ON_ITEM_DELIVERED` permanecem no acerto | Conclusão operacional canônica independente de recolhimento; teste antes do caixa |
| Corrida/identidade | `DeliveryRun` existe, mas agrupamento do mapa e contrato do portal ainda usam identidades antigas | Uma identidade operacional persistente, com plano/tentativa/versionamento coerentes |
| Cancelamento em rota | Geometria da próxima parada pode continuar partindo do destino cancelado | Replanejamento explícito do restante, com origem/proveniência corretas |
| Portal/resposta antiga | `load`, `act` e reducer permitem aceitar visões sem versão operacional e limpar `busy` | Reproduzir a corrida de respostas e impedir regressão e desbloqueio indevido |
| Portal/atualização | Leitura periódica de 60 s, com suspensão durante digitação, é a base atual | Canal leve e privado de mudanças + ressincronização; sem reconstruir histórico por batida |
| Portal/comandos | Chaves baseadas apenas em ação e deliveryId não distinguem nova tentativa operacional | Identidade de intenção e tentativa, envelope imutável e recuperação de resultado incerto |
| Portal/pagamento | Declaração de uma forma, seletor restrito e pouca representação de exceções | Alteração real de forma, divisão, parcial e não recebido, sem poderes de caixa |
| Portal/ocorrências | A jornada principal não oferece tratamento integrado equivalente ao caminho feliz | “Tive um problema” com propagação, responsável, resolução e trilha |
| Portal/UI | Ainda há textos de confirmação antiga, substituição ampla da raiz e hierarquia a melhorar | Experiência centrada na tarefa; DOM estável; código, valores e CTA acessíveis |
| Localização | Página oculta interrompe coleta; não há prova de rastreamento contínuo em segundo plano | Comportamento web honesto, retomada correta e identificação da idade/proveniência |
| Recibo financeiro | API por corrida existe, mas falta experiência completa no financeiro | Tela/integração do recibo, histórico e pendências, com mesma fonte contábil |
| Desempenho | Restam estouros, `busy` amplo e medição sem Mapbox/GPU representativos | Corrigir causas, medir motor real, preservar funcionalidade e evidenciar limites |
| Responsividade | Aviso global de largura mínima bloqueia parte do uso móvel/zoom | Reflow funcional das superfícies afetadas, sem eliminar o restante da operação |
| Sinapse | Matriz majoritariamente estimada; parâmetros fixos; qualidade UNKNOWN; resultados incompletos | Completar dados/configuração, aplicação segura do plano e observação de resultados |
| Propagação transversal | A conclusão não está demonstrada para todos os produtores/consumidores | Testes reais entre portal, central, pedidos, KDS, estoque, cliente, financeiro e canais |

Não reabra o bug A→B como se nada tivesse sido corrigido: preserve a âncora pelo fato já implementada e amplie suas provas. Não afirme vazamento de memória apenas porque o heap subiu numa janela. Não declare todos os cancelamentos quebrados se o defeito estiver numa combinação específica. O relatório final precisa separar fato, consequência reproduzida e risco.

## 3. Invariantes e responsabilidades: a base que nenhuma otimização pode violar

Defina os contratos antes de distribuir trabalho entre agentes. Nomes sugeridos aqui são conceituais; reutilize nomes e tipos existentes quando corretos.

| Conceito | Autoridade | Não confundir com |
|---|---|---|
| Entrega física aceita | Comando autorizado do entregador/operador de exceção, com prova aplicável | Dinheiro recolhido ou prazo estimado vencido |
| Pedido/itens concluídos | Serviço canônico de operação, segundo origem e política | Fechamento da conta |
| Consumo de estoque | Política configurada e razão idempotente existente | Qualquer mudança de badge |
| Declaração de pagamento | O que a pessoa informou na porta, com autoria | Liquidação do PSP ou entrada no caixa |
| Recebimento comprovado | Núcleo financeiro/provedor conforme meio | Intenção do checkout |
| Custódia/recolhimento | Comando autorizado do funcionário | Segunda venda ou segundo pagamento |
| Presença/retorno | Fato observado ou relato identificado | Geocerca/ETA como prova absoluta |
| Corrida | Viagem identificada e seu ciclo operacional | Token duradouro de acesso do motoboy |
| Tentativa de uma parada | Execução específica autorizada | O deliveryId reutilizado para sempre |
| Plano | Versão de decisões e geometrias | Histórico físico reescrito |
| GPS | Observação com horário, precisão e lacunas | Simulação, odômetro ou comprovante financeiro |
| Previsão | Estimativa atualizada, com base e limites | Promessa original reescrita para esconder atraso |

O motoboy não vira funcionário do caixa. Para reutilizar regras de pedido/estoque, introduza um ator de domínio restrito ou mecanismo equivalente; **não fabrique um JWT de administrador** e não afrouxe os guards das APIs existentes.

Um cancelamento de entrega não cancela automaticamente venda, nota, pagamento ou estoque. A resolução segue os domínios canônicos e a autoridade do canal. Uma nova tentativa logística não consome os mesmos itens de estoque uma segunda vez; um reenvio com novos itens precisa de identidade própria conforme a política real.

O tempo pode mudar a previsão e os avisos. Não pode marcar entrega, chegada, recolhimento, pagamento ou disponibilidade física sozinho. Nenhuma animação, `transitionend` ou contador é gatilho de mutação de negócio.

## 4. Prioridade máxima: conclusão física canônica antes do recolhimento

### 4.1 Reproduzir a lacuna no momento certo

Monte um pedido `PUBLIC_LINK` com corrida, cozinha pronta, pagamento na entrega e política `ON_ITEM_DELIVERED`. Execute somente `Entreguei` pelo endpoint público real, com código quando exigido. Antes de qualquer baixa ou recolhimento, confira `DeliveryOrder`, pedido, itens, KDS/passe, estoque e acompanhamento. Esse é o teste central; a contagem de movimentos depois de `Recolher` não substitui esta prova.

Inspecione `CourierLinkService.reportDelivered`, `DeliveryService.settleDeliveryWithin`, `consumeDeliveredItemsWithin`, `concludeRouteOrderWithin`, os consumidores de eventos e o kernel HTTP de transação/idempotência. Identifique todos os escritores relevantes. Não mova trechos mecanicamente sem conferir origem do pedido, autorização e ordem de locks.

### 4.2 Extrair uma única autoridade de conclusão operacional

Crie ou evolua uma primitiva canônica para aceitar o fato físico e aplicar seus efeitos operacionais. Ela precisa ser reutilizada pelos caminhos compatíveis, sem duplicar regras em portal, baixa, integração e worker.

No caminho saudável, o mesmo comando deve aceitar a entrega, preservar o instante físico, concluir pedido/itens aplicáveis e produzir exatamente os efeitos de estoque configurados para a entrega. Mantenha o pagamento na porta como declaração quando for esse o contrato; não grave `settledAt`, não abra caixa, não crie um recebimento apenas para concluir a comida.

Trate os momentos de estoque explicitamente: `ON_ITEM_DELIVERED` pertence à conclusão física; `ON_BILL_CLOSED` continua no fechamento financeiro; consumo já feito em etapa anterior não se repete. Preserve a idempotência por item/efeito existente e as regras de insumo, desperdício, devolução e estorno. Atualize agregados/relatórios sem contabilizar a mesma venda duas vezes.

Registre fato, autoria, versão e intenções duráveis de efeitos no mesmo commit. Efeitos locais pequenos podem compartilhar a transação; efeitos desacoplados precisam de outbox/registro durável, consumidor idempotente e recuperação comprovada. No caminho normal, a operação completa deve convergir dentro da meta de propagação, sem depender do próximo recolhimento.

**Exceções de estoque:** uma inconsistência contábil não autoriza inventar que o cliente não recebeu. Separe falha técnica antes do aceite de um fato físico já aceito. Quando uma regra impedir o lançamento depois de um fato aceito, registre a pendência explícita e durável, alerte o responsável e recupere pelo serviço canônico. Não descarte exceção com `catch`, não libere estoque negativo silenciosamente e não declare o efeito concluído sem razão gravada. Documente essa política; o caminho saudável continua exigindo o efeito correto antes de recolher.

A prova de entrega e a autorização continuam falhando fechadas: essa representação de pendência não permite aceitar código inválido nem comandos de outra corrida. O horário aceito pelo servidor, o horário observado quando suportado e o horário de processamento são distintos; não use o relógio do navegador como autoridade irrestrita.

### 4.3 Transações e compatibilidade financeira

Defina uma ordem única de locks compatível com pedido, conta, entrega/corrida e ingredientes. Compare com a hierarquia real existente; não prescreva uma ordem nova local que inverta as demais. Considere entrega física concorrendo com recolhimento, pagamento, cancelamento, duas corridas e reenvio do mesmo comando. Releia sob trava e use unicidade/invariantes, não só botão desativado [T03].

A baixa e `Recolher` devem deixar de ser o primeiro gatilho operacional para corridas novas. Para registros legados sem efeito de conclusão, ofereça recuperação explícita e idempotente pelo mesmo núcleo; não mantenha dois caminhos concorrentes para sempre nem marque histórico corrigido sem evidência.

Emita as notificações somente após o commit real. Um método terminar sua transação interna não significa commit se o kernel HTTP mantém uma transação ambiente. Use hooks pós-commit ou dreno durável compatível com esse kernel. Teste um rollback após o handler: nenhuma outra tela pode receber sucesso de um fato revertido.

## 5. Uma identidade de corrida até o último consumidor

Use `DeliveryRun.id` como identidade da viagem nova no servidor, DTO, portal, doca, inspetor, mapa, recibo, histórico e decisões da Sinapse. O agrupamento por `courierId + dispatchedAt` fica apenas em adaptador legado demonstrável. Não misture registros incertos nem crie corrida nova a cada refresh.

Separe: credencial do entregador; corrida; associação da entrega à corrida; tentativa da parada; revisão do plano; versão do agregado. Se houver equivalentes, consolide-os. Preserve o vínculo histórico ao reatribuir ou tentar novamente; não zere colunas e destrua a evidência de quem tentou antes.

Defina no contrato a corrida fisicamente ativa e a próxima reserva. O portal não deve juntar paradas de duas saídas como uma viagem. Uma nova saída física para a mesma pessoa exige disponibilidade validada no servidor; uma reserva futura não comprova chegada à loja.

A credencial determina a pessoa e o alcance; `runId` enviado pelo cliente é conferido contra esse alcance. Uma alteração de design/DTO não amplia acesso. Token revogado, tentativa antiga, corrida encerrada e vínculo transferido recusam comandos novos e replay inadequado, com resposta que permita recuperar a jornada correta.

Para a projeção operacional, use revisões persistidas ou mecanismo comprovadamente ordenável. Se a versão da corrida não sobe com pagamento, ocorrência ou mudança de parada, ela sozinha não ordena a projeção completa. Defina uma revisão da projeção ou vetor de revisões; não some versões nem use `Date.now()` do cliente. Atualizações GPS devem poder evoluir separadamente, sem provocar conflito financeiro a cada posição.

Migração aditiva, índices e preenchimento idempotente só onde a associação for comprovável. Não reescreva documentos históricos, dinheiro ou preços de corridas encerradas. Contabilize registros legados que ainda precisam do adaptador e documente como deixarão de depender dele.

## 6. Relógio e geometria corretos, inclusive quando a ordem real muda

Preserve a correção A→B: saída da loja ancora a primeira perna; conclusão física aceita da parada anterior ancora a estimativa seguinte. O início dessa estimativa não é prova de movimento observado. Hora original prometida ao cliente não muda.

Não escolha a próxima parada por `settledAt`. Não reinicie o trajeto na loja após F5. Os dois motores e o portal usam a mesma identidade, ordem aplicada e horários canônicos. Filtros de cartões e culling visual não removem dados necessários para reconstruir a corrida.

**Cenário obrigatório:** loja→A prevista em 10 min, A→B em 6 min. Saída 20h00. A entregue 20h07: B começa na estimativa de 20h07. A entregue 20h18: B começa em 20h18, não aparece concluída. B entregue 20h25: retorno estimado a partir desse fato, sem tocar dinheiro.

**Fora de ordem:** corrigir apenas o maior timestamp não basta. Se B foi entregue antes de A, a volta final precisa partir de onde a execução realmente terminou, não necessariamente da última parada planejada. Distinga sequência planejada, observações, replanejamento aplicado e ponto operacional de referência. Se não houver geometria nova confiável, mostrar retorno pendente de cálculo/estimado com origem identificada, nunca reutilizar uma linha que sai de outra casa.

Cancelamento não equivale a visita ao endereço cancelado. A hora do cancelamento não pode provar que o entregador esteve lá. Entrega frustrada pode exigir retorno da mercadoria, nova tentativa ou decisão da loja; não marcar como entregue para liberar a volta.

As assinaturas/caches de movimento devem considerar revisão do plano, perna ativa, horários, geometrias pertinentes, retorno, estado da posição e tentativa. Reduza custo com versões/cache, sem comparador que esconda mudanças legítimas. Verifique convenções `[lng, lat]` e `[lat, lng]` em todas as simplificações, bounds e adaptadores.

## 7. Replanejamento real do restante, sem trocar a rota silenciosamente

Implemente uma ação contextual de revisar a corrida quando houver cancelamento, destino corrigido, falha, retorno com mercadoria, troca autorizada ou ordem real diferente. Não deixe a solução presa em uma função pura sem gatilho na central e sem consumo pelo portal.

O plano novo preserva o prefixo executado e os fatos físicos. Calcula somente o restante e a volta, partindo da melhor origem operacional disponível: observação GPS utilizável ou último marco conhecido, com origem/idade declaradas. Não encaixe um ponto aproximado na rua como observação certa sem evidência.

O contrato da prévia deve identificar: corrida, revisão de base, paradas que permanecem/saem, ponto de partida e sua natureza, sequência, geometrias, estimativas, motivo, capacidade e prazo de validade. Pedido cancelado sai do futuro, mas permanece no histórico. Não altere preço cobrado nem remuneração contratada apenas porque o desenho mudou.

Aplique por comando canônico, com versão e idempotência. Calcule rede/rotas antes de adquirir locks longos; ao aplicar, revalide tudo que pode ter mudado. Se mudou, conflito legível e nova prévia. Não confirmar composição A+B e despachar A+B+C silenciosamente.

O portal recebe “Rota atualizada pela loja”, indica a próxima tarefa e disponibiliza nova navegação. Se uma mudança exigir ciência humana, registre ciência quando a pessoa estiver parada, sem obrigação de toque enquanto dirige. A central distingue plano publicado, recebido e eventual ciência; não inventa que um aplicativo externo de navegação já aplicou a atualização.

Sem provedor de rota, preserve fatos e operação manual autorizada com limitação visível. Não fabrique uma rua reta nem bloqueie o registro de uma entrega que já aconteceu porque a próxima geometria está indisponível.

## 8. Propagação durável e versionada para toda a cadeia

Construa uma matriz por fato: produtor → validação → escrita/transação → evento/efeito → consumidor → projeção → tela → teste. Busque fora de `delivery`. Inclua entradas por balcão, link público e canal; checkout/agendamento; pedidos; KDS/passe; estoque; cliente; pagamentos/caixa; recibo; indicadores; integração e Sinapse.

Reutilize a infraestrutura de eventos e idempotência. Aceite entrega de mensagens ao menos uma vez; garanta efeito único no domínio. Não prometa mensagem exatamente uma vez. Repetição não pode duplicar estoque, pagamento, alerta sonoro, ocorrência ou ação no parceiro.

Eventos relevantes carregam IDs, versão/revisão, tenant/filial e correlação mínimos. Dados pessoais entram apenas nas projeções autorizadas. Entregador recebe sua operação, não o evento bruto de toda a filial. Um funcionário de cozinha não deve precisar de `delivery.view` ou permissão financeira para receber a atualização operacional que lhe cabe: emita/roteie pelos contratos corretos de cada domínio, sem ampliar salas indiscriminadamente.

Teste entrega física e recolhimento contra a transação ambiente, falha antes/depois do commit, publicação interrompida, reinício de worker e replay. Falha do socket não desfaz negócio aceito, mas não pode perder definitivamente efeito obrigatório. Drene pendências com checkpoints seguros, retries limitados e fila de investigação visível.

**Snapshot + eventos:** evite a lacuna entre obter snapshot e iniciar assinatura. Use revisão/cursor de referência, buffering limitado e reconciliação, ou protocolo equivalente demonstrado. Um simples contador de requisições local não resolve réplicas atrasadas nem integrações concorrentes. Uma leitura posterior no tempo pode conter estado anterior.

Não compare versões entre agregados distintos. Não deixe uma versão alta de uma corrida impedir outra corrida de atualizar. O cursor global de transporte não substitui a validade das projeções. Se faltar evento ou revisão compatível, releia a projeção correta e identifique a lacuna.

Posições podem ser consolidadas para desenho; fatos de entrega, cancelamento, pagamento, permissão e recolhimento não podem desaparecer num debounce. Use janela limitada e recuperação da cauda. Após reconectar, apresentar estado atual sem reproduzir toda a história de animações.

Revise também o varredor do parceiro: preserve a correção de atribuído ≠ chegou e o checkpoint já implementado. Prove que a estratégia não perde mudanças empatadas em horário, registros atualizados durante a leitura ou transações que se tornam visíveis depois de avançar o checkpoint. Não remova um mecanismo correto só para instalar outro por moda.

## 9. Portal: sincronização leve sem esperar 60 segundos

### 9.1 Separar operação, histórico e dados raros

Disponibilize uma projeção enxuta da corrida atual: identidade/tentativa, estado, revisão, próxima parada, dados necessários para atender, pagamento na porta, ocorrências, retorno e capacidades. Histórico, remuneração de 7/30 dias, viagens antigas e geometrias extensas devem ser obtidos por demanda/paginação. Uma alteração de status não recalcula toda a remuneração.

O endpoint de GPS retorna um recibo pequeno. GPS não é pretexto para atualizar a visão inteira nem método improvisado de trazer pedidos. Sua ausência não pode impedir a entrega de eventos operacionais.

### 9.2 Canal privado de atualização

Implemente notificação de mudanças enquanto o portal estiver ativo, reaproveitando transporte disponível ou uma solução leve como SSE/stream/long-poll, escolhida depois de verificar infraestrutura. Um canal por sessão/escopo, não por cartão. Avalie custo, limites de conexão, autenticação e consumo de bateria [T05].

Não conecte o portal anônimo à sala de funcionário nem exponha token duradouro em URL de analytics, query de terceiros ou logs. Preserve o modelo de acesso existente ou use credencial curta e restrita para o stream, com revogação, CORS/origem e expiração explícitos. Não presuma headers arbitrários no `EventSource` nativo: confirme o mecanismo suportado antes de implementá-lo.

O evento pode avisar somente que uma projeção mudou; o cliente lê dados sob autorização atual. Não vaze endereços de outros clientes. Credencial revogada fecha o canal e limpa dados privados, inclusive quando não ocorre novo clique.

Recarregamento ao foco/visibilidade e polling de segurança continuam como recuperação, não como única atualização de uma operação ativa. No modo degradado, use cadência adaptativa com backoff/jitter, tempo limite e limite de concorrência. Não reduza todo polling a 1 s para atingir a meta.

### 9.3 Digitação e atualizações críticas

Não suspenda informações de pagamento, cancelamento ou permissão só porque o campo de código está focado. Preserve o nó/input, o rascunho, seleção e teclado; atualize o restante de forma localizada. Quando a atualização invalida o comando sendo preparado, mostre o motivo no mesmo contexto e peça nova intenção sobre os dados novos.

Diferencie “conectado ao canal”, “operação atualizada”, “última atualização há…”, “reconectando” e “sem confirmação do envio”. Só declare sincronizado depois de observar uma revisão válida. Abrir mapa externo e voltar deve recuperar a corrida correta sem F5.

## 10. Portal: fechar a corrida entre leitura e comando

Reproduza com Promises controladas, endpoint/stub de rede e navegador real:

```text
GET A começa na revisão 10.
Motoboy envia “Concluir entrega” da parada 1.
POST responde com revisão 11 e próxima parada 2.
GET A termina devolvendo revisão 10.
Resultado obrigatório: revisão 11 permanece; nenhuma volta à parada 1.
```

Teste também a ordem inversa: GET responde enquanto o POST ainda está em voo. **A leitura não limpa o estado de processamento do comando.** `busy` deixa de ser um campo apagado por qualquer `view`; passe a acompanhar intenção, alvo e fase do comando independentemente da projeção observada.

Separe `loadingSnapshot`, `connectionState`, `operationalView`, `activeCommand` e rascunhos. Não introduza duplicação de toda a operação em vários stores. Atualização de rastreamento não possui autoridade para regredir uma entrega.

Ao aceitar uma visão, confira escopo, geração de sessão, identidade, revisões e validade. Descarte resposta de sessão anterior, corrida trocada ou revisão incompatível. Resposta desconhecida pode disparar ressincronização; não simplesmente ordenar status por um ranking global, pois cancelamento, correção e nova tentativa não cabem numa lista linear.

Quando um comando confirmado já não corresponde à parada que está na tela, processe seu recibo sem enviar a ação novamente para a parada atual. Recibos podem chegar fora de ordem; o foco e o toast não devem dizer que o novo alvo foi entregue.

Controle `pageshow`/bfcache, `pagehide`, visibilidade, foco, desmontagem e mudança de credencial. A retomada cria no máximo um canal ativo e um conjunto de timers; callbacks antigos não ressuscitam estado privado. Abortar um request no cliente não prova que o servidor abortou a mutação.

## 11. Portal: idempotência, resultado incerto e conclusão em um gesto explícito

### 11.1 Identidade da intenção

Defina um envelope imutável de comando com identificador da intenção, corrida, parada/tentativa, revisão de base pertinente e declaração que o usuário aprovou. A chave de idempotência representa a mesma intenção na mesma tentativa, não o deliveryId para sempre. Valide unicidade também no domínio: duas chaves diferentes não autorizam duas conclusões da mesma tentativa.

Reenvio de uma intenção incerta reutiliza chave e conteúdo. Uma nova declaração após recusa definitiva pode ser uma nova intenção; não altere corpo de uma intenção pendente e não gere chave nova só porque houve timeout. O servidor precisa rejeitar tentativa antiga mesmo quando o token duradouro continua válido para a pessoa.

Considere uma máquina de estado equivalente a `preparando → enviando → confirmado | recusado | resultado incerto → reconciliando`. Não precisa usar esses nomes literais. Timeout/502/503 não provam ausência de commit. Ofereça consulta de resultado/recuperação pelo recibo ou mecanismo canônico; reenvie somente com as garantias existentes.

O rascunho financeiro da parada atual não pode ser perdido por uma mensagem de GPS ou refetch. Após resultado incerto, a tela preserva o conteúdo da intenção até resolver o desfecho. Nova corrida não herda rascunho nem tentativa do pedido anterior. Não use cache indiscriminado de dados pessoais/segredos para simular suporte offline.

### 11.2 Código e pagamento no mesmo contexto de trabalho

Reduza os passos visíveis sem afrouxar a prova. A experiência desejada é preencher o necessário e usar uma ação explícita como **“Concluir entrega”**. Não pedir “Cheguei” como pré-requisito universal, “Conferir”, outra tela e “Entreguei” quando o mesmo gesto autorizado pode coordenar a sequência.

Pode manter as rotas internas separadas de verificar código e concluir entrega, coordenando-as sob uma intenção visível. Verificar o código e depois concluir exige estados intermediários seguros: se a segunda chamada falhar, mostrar “Código conferido · conclusão pendente”, reconciliar e não reaplicar uma mutação indiscriminadamente. Não faça o dinheiro depender da animação ou de sucesso de navegação externa.

**Não autoentregue por digitar o sexto dígito.** Só a ação explícita de concluir autoriza a conclusão. Uma verificação avulsa de código não significa que a comida foi entregue. Se o usuário mudar de corrida/cancelar o fluxo antes do envio, não dispare conclusão tardia de outro alvo.

Preserve limites de tentativas e a semântica de retry da prova: um mesmo envio não consome duas tentativas; um erro legítimo novo não fica preso num recibo antigo. Código errado não pode perder a contagem por rollback. O valor do código não entra em log, analytics, storage, URL nem em fingerprint reversível por força bruta de seis dígitos. Reaproveite o mecanismo seguro atual.

Não desligue o portal inteiro enquanto uma ação ocorre. Bloqueie apenas ações conflitantes; navegação, endereço e contato continuam legíveis. A resposta visual inicial é imediata, mas o sucesso só aparece após prova do servidor. Repetir evento não repete som/vibração.

### 11.3 Rede indisponível

Não rotule como entregue uma ação apenas salva localmente. A camada offline mínima deve preservar o contexto seguro e indicar que falta confirmação. Reenvio e reconciliação devem ser seguros após foco/F5/retomada conforme os dados disponíveis.

Uma fila offline durável de comandos só pode entrar se houver contrato explícito de retenção, revogação, tentativa, prazo, criptografia quando necessária, limpeza e recuperação. Não é obrigatório criar essa fila para fechar esta V3; é obrigatório que o fluxo online e a recuperação de incerteza funcionem sem mentir. Se implementar fila, todos os testes adicionais de reatribuição, token revogado e tentativa encerrada passam a ser obrigatórios.

## 12. Portal: pagamento real na porta sem transferir burocracia ao funcionário

### 12.1 Distinguir pedido, declaração e comprovação

Apresente de forma clara: valor devido agora; meio esperado; valor declarado; meio efetivamente informado; troco; eventual pagamento comprovado. **Intenção do cliente não é pagamento. Declaração do motoboy não é confirmação do PSP.** Use saldo canônico da conta e evidência do canal onde não houver conta local.

Não permita que uma intenção `PIX_ONLINE` não liquidada apareça como “Já pago”. Também não cobre de novo um pagamento online comprovado. Mudança de saldo durante a viagem precisa alcançar portal, central, resumo e financeiro.

### 12.2 Alteração de meio e pagamento dividido

Ofereça uma ação secundária curta “Pagou de outra forma”. Se o cliente escolheu cartão e na porta pagou Pix, o portal não fica preso a crédito/débito. A lista deve obedecer aos meios aceitos pela loja e ao contrato do canal; meio proibido ou sob autoridade do parceiro não é silenciosamente habilitado.

Implemente declaração de parcelas, quando permitida, reutilizando o domínio financeiro e tipos de centavos inteiros. A interface só revela a divisão quando necessária. O caso normal mantém um único bloco compacto e a mesma ação de concluir, sem modal de caixa.

O contrato precisa representar pagamento parcial e **“Não recebi o pagamento”**, além de forma desconhecida. Uma entrega física verdadeira pode ser concluída com essa ocorrência explícita, sem declarar uma forma fictícia e sem quitar a conta. O resumo na central aponta a pendência real.

Valide soma das parcelas, saldo de referência, limites, valor entregue em espécie e troco. Não use ponto flutuante como razão contábil. O cliente pagar mais em espécie pode significar troco, não venda maior. Gorjeta e remuneração têm tratamento próprio quando o produto as suporta; não deduza uma da outra silenciosamente.

### 12.3 Corrida entre pagamento online e relato da porta

Congele os dados que o motoboy viu na intenção e confira a versão/saldo no servidor. Se um Pix liquidou durante o gesto, não transforme automaticamente a declaração antiga de R$ 100 em declaração de R$ 60. Preserve o que foi informado e reconcilie o conflito, sem inventar troco devolvido ou cobrar um segundo pagamento.

Diferencie “saldo mudou antes de receber” de “valor já foi recebido na porta e o pagamento online chegou depois”. O segundo é uma ocorrência financeira, não motivo para apagar um fato relatado. A resolução e eventual estorno continuam no domínio autorizado.

Declare somente o que o usuário confirmou no contexto mostrado. Não preencher dinheiro como meio universal, zero como dado ausente ou nota combinada como prova de que foi recebida. Nos casos conhecidos, use um texto claro da ação e prefill identificado; mantenha alteração acessível.

### 12.4 Consumidores e recolhimento

A declaração tem identidade/revisão e autoria. Ajustes posteriores são correções auditadas, não edição silenciosa de histórico. Uma repetição do mesmo comando não altera a declaração anterior. O recolhimento consome a declaração atual legítima e os pagamentos comprovados sem dupla contabilização.

O funcionário deve continuar vendo valores prontos para recolher no caminho normal. Divisão e alteração declaradas corretamente no portal não exigem reclassificar tudo no retorno. Pendências aparecem somente onde informação/comprovação realmente falta.

**Fixture obrigatória:** fundo de troco R$ 30; A de R$ 70 recebido com nota de R$ 100 e troco R$ 30; B de R$ 50 pago online. Espécie sob custódia no retorno R$ 100, sendo R$ 70 de venda e R$ 30 de fundo devolvido; nunca R$ 100 de receita nova. Acrescente divisão em dinheiro + eletrônico, subpagamento e pagamento online concorrente.

## 13. Ocorrências: “Tive um problema” integrado à operação

Implemente a ação no contexto da parada/corrida, sem esconder atrás de uma tela técnica. Tipos iniciais: cliente não encontrado, endereço incorreto, acesso impedido, problema com o pedido, problema no recebimento e impedimento do veículo/entregador. Reutilize a taxonomia existente ou introduza códigos pequenos e estáveis.

Use poucos campos: tipo, descrição curta quando necessária e fato operacional relevante. Evidência adicional é opcional e proporcional; não torne fotografia, localização precisa ou gravação obrigatórias sem política aprovada. Evite coletar dado de terceiros que não ajuda a resolver a ocorrência.

Toda ocorrência possui identidade, corrida, parada/tentativa quando aplicável, autoria, horário, estado, responsável e resolução. O motoboy vê “Enviado à loja”, “Em análise” ou a instrução realmente registrada; não um toast sem trilha. A central recebe um cartão/sinal contextual com ligação à mesma ocorrência.

A loja pode responder com instrução, autorizar nova tentativa, corrigir destino, replanejar ou encaminhar ao cancelamento/estorno próprio. Distinguir “notificada”, “vista” e “resolvida”; não marcar como vista quando apenas foi enviada ao socket.

Retorno com mercadoria precisa de caminho explícito. A regra antiga “só pode voltar se todas entregues” não pode obrigar uma entrega falsa. Permita paradas encerradas por ocorrência autorizada, mantendo a venda/estoque/destino da mercadoria pendentes conforme a política. A localização física e o dinheiro são eixos distintos.

Não crie uma segunda central de suporte genérica, chat ilimitado ou nova integração externa como condição para entregar. Um ciclo de ocorrência/instrução com eventos, histórico e contato da loja resolve o escopo. Não incentive interação ao dirigir e não crie ranking de velocidade.

## 14. Portal novo: hierarquia de tarefa, não apenas uma nova cor

### 14.1 Direção de produto e identidade

O portal deve parecer uma ferramenta profissional do MaWall para o trabalho na rua. Preserve a marca e os tokens realmente utilizados, incluindo a linguagem da loja pública quando ela é o contexto do portal. Não imponha dourado da central ao portal se isso romper o design system; não invente marca ou importe template genérico.

A prioridade visual é: **destino atual → ação útil agora → pagamento/instrução indispensável → progresso → dados secundários**. Nome do entregador, relatórios e configuração de GPS não devem ocupar mais atenção que o próximo endereço.

Use tipografia legível, superfícies com contraste, ícones consistentes e espaço de respiro. Como metas de produto: corpo em torno de 16 px; endereço/valor principal com destaque; alvos principais de 48–56 CSS px; números tabulares. Ajuste aos tokens e valide em aparelhos, sem minificar texto para tudo caber.

### 14.2 Composição principal

| Área | Implementação esperada |
|---|---|
| Cabeçalho | Loja, identidade curta da corrida e estado compacto de atualização; contato da loja acessível |
| Etapa atual | “Próxima parada” ou “Na porta”, com posição na corrida e previsão identificada quando disponível |
| Destino | Endereço completo e referência de acesso; cliente e pedido identificáveis, sem truncar informação essencial |
| Navegação | Um CTA “Navegar”; escolha de aplicativo lembrada como preferência, com troca fácil e fallback web |
| Atendimento | Valor devido/comprovado, troco e observações necessárias; itens em detalhe progressivo |
| Conclusão | Código/declaração só quando pertinentes; uma ação explícita, com estado e erro locais |
| Exceção | “Tive um problema” sempre encontrável quando há tarefa ativa |
| Restante da corrida | Próximas paradas compactas; concluídas recolhidas visualmente e consultáveis conforme acesso |
| Retorno | Endereço da loja, navegação, presença/retorno e resumo canônico de custódia/pendências |
| Histórico | Corridas/ganhos fora do caminho crítico, paginados e claramente separados do dinheiro da loja |

“Um CTA Navegar” não obriga detectar aplicativo instalado por técnica frágil. Use links/contratos suportados, opção de escolha e fallback. O token do portal nunca acompanha a navegação externa como referrer/dado desnecessário.

### 14.3 Estados completos

Implemente e capture: aguardando corrida; corrida recém-despachada; indo à primeira parada; atendimento; código necessário/errado/bloqueado; pagamento conhecido/alterado/dividido/não recebido; envio em curso/incerto; próxima parada; ocorrência aguardando instrução; rota atualizada; retorno; aguardando recolhimento; recolhido com acerto pendente; corrida encerrada; link expirado/revogado; rede oscilando.

A ausência de tarefa não é erro. A ausência de atualização não é fila vazia. Token revogado não deve deixar endereço antigo visível indefinidamente. Um pedido pago não deve continuar pedindo valor devido porque a tela congelou durante a digitação.

Na tela de retorno, disponibilize o que o motoboy deve apresentar à loja a partir de **projeção canônica do servidor**: espécie esperada, fundo e declarações eletrônicas separados, com qualidade/pendência explícitas. Não faça uma segunda calculadora de recolhimento no frontend. “Esperado” não significa “contado pelo funcionário”.

### 14.4 Fluxo, foco e linguagem

Depois do sucesso de A, atualize a próxima tarefa sem recarregar a aplicação. O foco vai ao contexto correto somente quando o comando do usuário causou a mudança; um evento de fundo não arranca o foco do campo ou da leitura. Preserve navegação para histórico, botão voltar e estado útil da página.

Revise todas as frases antigas de “o restaurante confirma”. Escreva o eixo correto: entrega realizada; retorno informado; aguardando recolhimento; acerto pendente. Não substitua cegamente todas as ocorrências: algumas confirmações financeiras continuam legítimas.

`Cheguei` pode existir como secundário útil, sem forçar segundo relato onde a conclusão já comprova o atendimento. Código e declaração continuam proporcionais. Não mova três modais da central para o bolso do entregador.

Uma barra inferior com ação pode ser usada se melhorar alcance, mas precisa respeitar teclado, safe areas, zoom e conteúdo. Não cubra o endereço, campo ou mensagens. Não transforme swipe, pressão longa ou arraste em único caminho para concluir; mantenha alternativa acessível e intenção inequívoca.

## 15. Portal: DOM estável, animações úteis e acessibilidade

### 15.1 Atualização localizada sem trocar a stack

Reavalie `root.replaceChildren(renderAppFragment(...))` no caminho recorrente. Não é proibido usá-lo no bootstrap/expiração; o objetivo é evitar reconstruir a raiz inteira por GPS, status de conexão, envio de comando ou leitura periódica.

Crie regiões/componentes pequenos com identidade por corrida/parada/tentativa. Atualize textos, estados e subárvores necessárias, preservando inputs, caret, seleção, composição IME, teclado móvel e `<details>`. Reutilize a estrutura atual se permitir essa granularidade. Não adicione React, biblioteca de diff ou store global novo sem justificar custo e benefício.

Mantenha escaping/sanitização e política de conteúdo. Não obter performance usando `innerHTML` com nome, endereço, instrução ou erro externo não escapados. URLs precisam de esquemas/hosts permitidos conforme a função; dados de servidor não viram seletor CSS sem validação.

Leitura bem-sucedida não apaga automaticamente um erro de comando ainda pendente de resolução. Banner, campo e recibo devem ter ciclo próprio. Atualização de contadores/tempo não remonta mapa nem formulário.

### 15.2 Catálogo de movimento

Implemente transições coerentes, curtas e localizadas. Valores abaixo são orçamento inicial de design, não espera artificial:

| Mudança | Tratamento proposto |
|---|---|
| Toque/foco | Feedback em 80–120 ms sem deslocar layout |
| Mudança de estado | Ênfase local em 120–180 ms; texto correto imediatamente |
| A concluída → B atual | Transição de até 220 ms no cartão/linha; B já utilizável |
| Nova instrução/ocorrência | Entrada discreta, sem tremer toda a tela ou repetir alerta |
| Recolhimento confirmado | Check curto e recibo disponível; sem animação de valores intermediários |
| Troca de seção/inspetor | 160–240 ms com foco e scroll preservados |
| Movimento reduzido | Sem deslocamento decorativo e sem voo de câmera; mesmos dados e ações |

Não use animação para encobrir latência real ou deixar botão bloqueado até `animationend`. Não reproduza a entrada de toda a lista por refetch. Um resultado mais novo interrompe decoração antiga, em vez de formar fila de animações. Favoreça propriedades de baixo custo e meça qualquer efeito de layout/blur [T08].

Sons/háptica opcionais, breves, desativáveis e deduplicados; não são a única confirmação e não devem pressionar interação em movimento. Nada de confetes, partículas, competição por velocidade ou um mapa 3D permanente na tela do celular.

### 15.3 Acessibilidade e reflow

Teste portal a 320/360/390/430 px, retrato/paisagem, texto ampliado, zoom e teclado aberto. Teste central em notebook baixo, tablet e zoom 200%; inclua reflow em largura CSS reduzida. Corrija o bloqueio do shell necessário para estas rotas sem redesenhar módulos alheios. Uma exceção espacial do mapa não justifica bloquear formulários e controles textuais [T06].

Defina foco visível, rótulos, contraste nos dois temas e alvos confortáveis. Teste com teclado e, quando possível, leitor de tela real. Não anuncie a lista inteira em `aria-live` a cada amostra/segundo; use região pequena para resultado e próxima tarefa. Erro pertence ao campo, não somente a um toast fora do viewport.

A próxima parada pode mudar enquanto o dedo está apoiado. Preserve a identidade do alvo entre `pointerdown` e intenção enviada; não permita que a conclusão de A se transforme em clique na conclusão de B. Teste com atualização e transição no mesmo intervalo.

## 16. Localização: funcionamento honesto e retomada robusta

A versão web precisa informar as condições reais: compartilhamento habilitado, localização recente, leitura suspensa, permissão negada, amostra antiga e retomada. O fato de a página estar instalada como PWA não é prova de GPS contínuo em segundo plano. Não use hacks de áudio, wake lock ou service worker para prometer uma capacidade não demonstrada [T02].

Enquanto houver consentimento e contexto autorizado, mantenha a coleta conforme o contrato atual. Pause o trabalho visual e a coleta exigida pela política quando a página fica oculta, a corrida termina ou a credencial é revogada. Não ampliar silenciosamente período, precisão ou retenção.

Ao voltar de Google Maps/Waze, recuperar primeiro a operação atual, depois a posição utilizável. Não animar lacuna antiga como trajeto observado. Uma amostra isolada não prova direção, visita à porta ou quilometragem integral. Retenção de trilha e pagamento por distância mantêm políticas distintas.

No painel, posição e seus metadados devem ter revisão própria. Atualize a idade da última observação corretamente, inclusive quando a rede cai. Se uma posição antiga for substituída por estimativa, rotule a mudança; uma moto não pode estar simultaneamente em dois lugares.

Esta V3 corrige a experiência web e seus limites. **Não inclui a criação silenciosa de um novo app nativo de rastreamento.** Quando rastreamento contínuo em segundo plano for indispensável, registre a capacidade separada, com permissões/plataformas, política, custo e teste físico necessários; mantenha-a desabilitada até implementação autorizada. Isso não bloqueia as demais correções.

## 17. Fechar a experiência financeira do recibo por corrida

Implemente o consumidor que falta: recibo acessível pela corrida, histórico e contexto financeiro pertinente. Reutilize a API e a escrituração existentes; não crie um recibo montado apenas pelo estado local depois do clique.

Exiba identidade da corrida, entregador conforme permissão, operador, datas distintas de retorno/recolhimento/acerto, espécie esperada e contada, fundo de troco, diferença e motivo, parcelas eletrônicas, pré-pagos, não recebidos, pendências e referências dos lançamentos. Não some pagamentos online, vendas em cartão e espécie como se fossem o mesmo dinheiro na mão.

O recibo original não é reescrito por um acerto posterior. Preserve histórico das contagens e correções, identidade da intenção e vínculos financeiros. Distinguir recibo do gesto de recolher, situação atual da corrida e revisão de acerto. Retomar após timeout deve recuperar o recibo correto.

A consulta de uma corrida já encerrada precisa funcionar depois de sair do snapshot ativo. Histórico paginado/pesquisável por campos autorizados; nenhum carregamento de dez mil registros junto com o mapa. Impressão/exportação só onde o produto já oferece ou onde for necessário, com o mesmo conteúdo canônico.

O portal recebe uma projeção limitada do próprio resumo, não acesso ao endpoint de funcionário/conta. Sua remuneração é outra informação: mostrar previsto, calculado e pago somente quando sustentados. Não apresentar remuneração calculada como transferida, nem descontar automaticamente diferenças da venda do valor devido ao entregador.

Mantenha “Recolher” em um clique normal sobre resumo/versionamento visíveis. Quando houver diferença real, fluxo contextual com motivo. Caixa fechado não inventa presença na rua: retorno físico permanece e acerto pendente continua encontrável, com recuperação. Políticas de bloqueio/liberação por dívida precisam de configuração autorizada, não nascer como efeito colateral da refatoração.

## 18. Corrigir os gargalos restantes sem retirar as funções do mapa

### 18.1 Ocupação por comando, não por tela inteira

Reproduza o achado de `busy` amplo ao despachar. Rastreie propagação de props, callbacks e contexto até `DeliveryRow`, `ActiveRow`, `RunCard`, botões e mapa. Um comando numa corrida deve atualizar apenas alvos/contadores semanticamente afetados; não redesenhar todas as linhas por compartilhar um booleano global.

Estabilize callbacks e assinaturas, isole estado efêmero e use seletores/subscrições adequados. Não silencie `exhaustive-deps` para congelar closure velha. Não use comparador que ignore versão, valor, permissão ou parada ativa. `memo` é ferramenta, não evidência de fluidez.

A camada de resumo financeiro pode ser pré-carregada em lote, com versão e cache por corrida, para evitar consulta individual por cada card. Não trocar rerender amplo por N+1 de requests. O mapa não deve receber geometrias novas porque a declaração de pagamento mudou.

### 18.2 Posição não precisa trazer toda a operação

Substitua a dependência exclusiva de invalidar todo o `map-snapshot` a cada GPS por atualização pequena e autorizada da projeção de posições, ou mecanismo equivalente. Pode usar evento mínimo + endpoint pequeno ou delta autenticado, depois de validar a privacidade do transporte. Não copie PII inteira para socket para economizar um GET.

Separe revisão de localização, metadados da corrida e geometria por plano. Preserve um snapshot periódico de reconciliação. Em lacuna, recupere posições sem recalcular pagamento/histórico. Mudança de fase/rota continua atualizando todos os consumidores corretos, independentemente da política de GPS.

Coalesça posições válidas por pessoa e render em janela limitada; não coalesça fatos de entrega/recolhimento como se fossem descartáveis. Não aumentar a taxa de GPS de produção para dar aparência de fluidez. Meça requests, bytes e consultas evitados e prove que as telas continuam atuais.

### 18.3 Motor, fontes e frames

Preserve a instância estável e a fronteira de erro do mapa. Tema rotineiro, seleção, valor e atualização de fila não remontam o motor. A fronteira evita propagação de erro; não evita CPU/GPU travada por si só.

Separe dados estáveis de pontos móveis. Faça atualização localizada da fonte pequena; não reenvie todas as rotas por frame. Use IDs e recursos públicos suportados do SDK para realce. `feature-state` não move geometria. Verifique versão e requisitos antes de usar `updateData` ou qualquer API incremental [T01].

Preserve o limite de marcadores ricos, camadas para volume e culling. Não deixe centenas de DOM markers ocultos consumindo listeners. Lista e contadores continuam completos mesmo quando o mapa agrega/detalha progressivamente. Histórico e miniaturas não criam um WebGL por item.

Mantenha um agendador próprio por superfície, não por motoboy. Não coloque posição interpolada no estado React da página inteira. Pré-calcule comprimentos/segmentos e use lookup barato; proíba hashing/serialização/simplificação de todas as rotas no frame.

Simplificação deve preservar extremos e paradas necessárias. Se o teto geométrico não comporta todas as âncoras, divida a representação ou explicite a limitação; não descarte destinos obrigatórios em silêncio. Teste geometria com curvas, mão única, retorno diferente da ida e as convenções de coordenadas nos dois motores.

Não confunda cadência de amostras, cadência do loop próprio e frames apresentados. Um loop de posição a 4 Hz pode ser uma política válida, mas não comprova animação a 60 fps. Mantenha movimentos pedidos quando úteis e compatíveis com orçamento; não esconda perda de fluidez apenas reduzindo todas as animações a zero.

### 18.4 CSS, sobreposição e memória

Reavalie o custo de blur/backdrop-filter, sombras grandes, transparência, `:has`, observadores de layout e redimensionamentos. Preserve o ganho já obtido. O modo padrão precisa ser legível sem efeitos caros obrigatórios; tema/estilo não podem mudar em reação a cada frame ruim.

Abertura da doca/inspetor deve preferir sobreposição estável. Agrupe resize real e teste loops de ResizeObserver. Câmera só por intenção; pan manual interrompe acompanhamento. Hover não desencadeia geocoder, nova source ou uma cascata de renders.

Investigue a retenção de heap por snapshots equivalentes e objetos retidos: mapas, listeners, DOM destacado, geometrias, métricas, filas, promises, closures e workers. Não diagnostique vazamento só por inclinação curta de heap sem coleta comparável. Também não ignore crescimento sustentado simplesmente porque o navegador tem GC.

Caches limitados por entries/bytes/retenção conforme a natureza; telemetria amostrada e bounded; nada de logs por frame. Cleanup de motor, inscrições, timers, media queries e observers. Se usar worker, um pool pequeno com versionamento/cancelamento e payload limitado; não um worker por entrega.

### 18.5 Modo leve e continuidade

Automático/Completo/Leve são preferências de apresentação, não flags de negócio. Reduza efeitos/detalhes com histerese quando necessário, mantendo fatos, endereço, valor, seleção, controles e capacidade de operar. Meça se o modo leve realmente melhora no hardware de referência.

Mapa indisponível preserva a central textual e comandos válidos. Se o roteamento necessário ao despacho estiver indisponível, esse impedimento é específico e deve ser explicado; erro no desenho não pode bloquear recolhimento ou inventar autorização de despacho.

Teste perda de contexto WebGL, falha de chunk/CDN/estilo/tiles, troca de motor, recuperação limitada, tema, aba oculta e retomada. Não alternar motores infinitamente. Após voltar, reconstruir estado vigente, não executar cinco minutos de frames atrasados.

## 19. Performance: comprovar, não somente medir

Os relatórios anteriores registraram melhora, mas também orçamentos não cumpridos e ambiente sem Mapbox/GPU representativos [R01, R09]. Use-os para localizar causas, não para afirmar resultados do HEAD sem nova execução. Medido, melhorou e aprovado são três respostas diferentes.

### 19.1 Metodologia obrigatória

Compare antes/depois com SHA, produção isolada, mesmo navegador, massa, seed, viewport, DPR, frequência de tela, modo visual, máquina e roteiro. Registre CPU/GPU, memória e rede quando disponíveis. Separe execução de perfil/vídeo da medição principal para identificar overhead.

Use pelo menos cinco rodadas curtas por célula, warm-up e amostra de interações explicitada. Reporte dispersão e percentis calculados sobre amostra adequada; não chamar cinco números de um p95 robusto de usuários. Não compare mediana anterior com p95 posterior como se fossem a mesma medida.

Faça perfis vazio; 10 paradas/3 entregadores; 60/15; 250/60; estresse 1.000/200; histórico 10.000 paginado. São fixtures sintéticas, não promessa de capacidade comercial. Cubra mapa parado, pan/zoom, digitação, rolagem, chegada de eventos, despacho e recolhimento concorrentes.

Teste o motor real com mapa carregado e cenário geográfico coerente, dentro de credenciais/cotas autorizadas. Mock de mapa comprova isolamento/contrato, não fluidez cartográfica. Software rendering é uma categoria separada; throttling de CPU não emula GPU nem bateria de celular.

### 19.2 Metas preservadas

| Indicador | Critério inicial da V3 |
|---|---|
| Feedback visual inicial de comando | p95 ≤ 100 ms no perfil controlado declarado |
| Interação crítica em laboratório | p95 ≤ 200 ms; distinguir rede da responsividade local |
| INP de campo, quando houver amostra | p75 ≤ 200 ms; não substituir por métricas de laboratório [T04] |
| Mapa completo em referência de 60 Hz | Alvo próximo de 60 fps e p95 de intervalo de frames ≤ 20 ms nas janelas definidas |
| Modo leve em referência limitada | Alvo de ao menos 30 fps sem perda de resposta dos controles |
| Trabalho próprio por frame | p95 ≤ 4 ms no desktop de referência |
| Tarefas longas próprias após aquecimento | Nenhuma ≥ 100 ms; investigar as ≥ 50 ms |
| Congelamento perceptível no roteiro | Nenhuma pausa ≥ 250 ms atribuível ao trabalho do mapa; tratar SDK também |
| Fato confirmado → telas ativas pertinentes | Até 2 s em ambiente saudável controlado, incluindo portal |
| Instância do mapa | Zero recriação por GPS, dinheiro, contador, recolhimento ou tema rotineiro |
| Geometria estável | Zero reconstrução por mero tick, GPS ou mudança financeira |
| Recursos em permanência/ciclos | Sem retenção sustentada não explicada no mesmo estado aquecido |
| Falha do motor | Lista e comandos válidos continuam acessíveis |

Não meça toque→quadro apenas pelo fim do `onClick`, resolução da Promise ou callback rAF. Use trace/Event Timing quando suportado e defina os marcos observados. rAF é um sinal, não prova isolada de frames apresentados. Pan/zoom precisa de medição própria, não somente INP [T04].

Os números são critérios de produto a testar, não garantia universal de qualquer aparelho. Não aumente metas no final para fazer um teste passar. Se um perfil não cumprir, registre a causa, corrija o que puder e mantenha esse gate reprovado/bloqueado, sem chamar o conjunto de “zero travamentos”.

### 19.3 Permanência e portal

Execute ao menos 30 minutos com eventos/interações, 20 ciclos de montar/desmontar/abrir inspetor e retomada após 5 minutos oculta. Compare recursos após voltar ao mesmo estado. Aumente a janela se o diagnóstico de memória permanecer inconclusivo; não force GC em produção como solução.

No portal, teste um aparelho representativo quando disponível: teclado, retorno de Maps/Waze, internet oscilando, tela bloqueada, rotação, modo economia e entrega com várias paradas. Emulação e screenshot não substituem isso. Sem aparelho ou credencial autorizada, a prova específica fica bloqueada e documentada; as demais frentes continuam.

## 20. Completar a Sinapse Chegada sem um segundo fluxo operacional

Não reescreva o núcleo puro já criado. Feche as ligações ausentes e não apresente constantes ou arrays vazios como aprendizado. Os limites atuais estão em [R10]. Entregue funcionalidades configuráveis e integradas; dados de produção e ganho comprovado exigem piloto autorizado.

### 20.1 Matriz dirigida e orçamento de provedor

Adicione capacidade de matriz de tempos/distâncias ao adapter de roteamento apropriado, ou integre o mecanismo já disponível. A→B e B→A podem ser diferentes; testar matriz assimétrica com oráculo pequeno. A matriz não contém a geometria final: obtenha as pernas do plano aplicado separadamente [T07].

Verifique perfil de transporte, área, limites, cotas, cache, termos e custos do provedor na versão/conta realmente utilizada. Não afirmar perfil exato de motocicleta se o provedor só oferece estimativa de carro. Particione chamadas com limites e concorrência controlados; não faça N² requisições sem orçamento.

Fallback geográfico continua permitido, mas explicitamente estimado. Nulo/inacessível não vira zero. Identifique proveniência/idade por célula quando necessário. Compare erro das estimativas com observações disponíveis sem chamar demonstração offline de tráfego ao vivo.

### 20.2 Configuração real por filial e entregador

Implemente cadastro/configuração, validação, leitura e consumo de capacidade, limite de paradas, tipo de veículo, disponibilidade e políticas de espera. Defaults atuais viram defaults identificados e editáveis por permissões adequadas, não regra individual fictícia.

Defina unidade de capacidade com significado: número de itens não representa automaticamente volume/peso da bolsa. Use dados configurados; sem esses dados, rotule a aproximação e não prometa restrição física validada. Capacidades/preferências não mudam acordos de remuneração silenciosamente.

Modos por filial integrados ao mecanismo de flags/configuração existente, com controle global de desativação e auditoria. `OBSERVE` e `ASSIST`; nenhuma ativação autônoma de produção, dinheiro, promessa ou logística externa. Não transformar ativação de Sinapse em liberação de entregas públicas/integrações.

### 20.3 Previsão de preparo e coleta

Revise fonte temporal das amostras: duração total de um ticket atribuída a cada item/categoria precisa ser tratada como aproximação, não tempo observado daquele item. Não contar duas vezes preparo paralelo, espera e serviço. Capture dados por etapa quando disponíveis; mantenha regras/medianas com amostra e limites declarados.

Previsão de pronto vencida não é pedido pronto. A confirmação real de produção e as janelas agendadas continuam sendo guardas do despacho. Retorno previsto vencido não é entregador presente. A sugestão identifica quem/qual etapa está impedindo uma saída, sem incentivar marcar tudo pronto para melhorar indicador.

KDS/expedição e central recebem a mesma recomendação válida, com motivo e possibilidade de override autorizado. Uma previsão não muda automaticamente a ordem de toda a cozinha a cada refresh e não declara alimento finalizado.

### 20.4 Qualidade na chegada com configuração utilizável

Implemente perfis de categoria/produto/embalagem e compatibilidade de carga, com herança/precedência simples, validação, permissões e ligação ao planejador. Não basta persistir um formulário que nunca entra no cálculo, nem continuar passando `profiles: []` por falta de integração.

Regras iniciais podem indicar limite operacional após pronto e risco estimado. Não inferir temperatura, segurança alimentar ou garantia sanitária de um cronômetro. Não inventar treinamento nem percentuais sem amostra. Configuração desconhecida continua UNKNOWN; configuração existente precisa efetivamente ser usada.

Instrumente observação opcional de qualidade/ocorrência, sem sobrecarregar o gesto normal do motoboy. Compare grupos/embalagens em piloto autorizado. Consentimento, acesso e retenção devem seguir os mecanismos do produto; não registrar identidade desnecessária para medir tempo/qualidade.

### 20.5 Da sugestão ao despacho do plano aprovado

Aceitar uma sugestão e registrar `ACCEPTED` não prova que o plano foi aplicado. Implemente ligação real com a preparação/despacho canônico: entregador, conjunto de paradas, ordem, geometrias e versões precisam corresponder ao que foi apresentado.

Escolha o fluxo coerente com a doca: um gesto explícito “Despachar esta corrida” quando já válida, ou “Preparar saída” quando ainda falta decisão. Evite aceitar em uma tela, atribuir via várias chamadas independentes e depois despachar um conjunto diferente sem avisar.

Não faça `Promise.all(assign...)` no navegador como substituto de aplicação transacional de plano. Servidor revalida prontidão, canal, capacidade, endereço, reserva, saldo relevante e versão. Uma sugestão expirada ou parada já tomada conflita sem meia corrida aplicada. Prefixo executado não muda.

A reserva por decisão deve proteger as entidades certas e ser liberada/expirar quando não usada. Atribuição manual, outra sugestão e despacho concorrem pelas mesmas invariantes; não basta impedir duas decisões de IA e ignorar o caminho manual.

### 20.6 Capacidade nas entradas e compromisso comercial

Integre avaliação de capacidade às cotações/aceites aplicáveis com modo observação/assistido. A cesta, endereço, janela, cozinha e frota influenciam a avaliação. Isócrona não é capacidade total. Duas aceitações simultâneas precisam de revalidação/reserva coerente.

Não alterar silenciosamente preço, raio ou promessa de pedido pago/aceito. Preserve compromisso original e previsão atual separados. Pedidos do parceiro seguem a autoridade/janela externa; estimativa local não é comando unilateral para o iFood.

### 20.7 Fechar o ciclo de resultados

Ligue decisão ao plano/corrida efetivamente executado, versões, overrides e fatos observados. Preencha `outcome` ou equivalente com prontidão, saída, atendimento, chegada, tempo de espera, pendências e disponibilidade de observação. Não use a hora de recolhimento como hora de entrega.

Observe o resultado por eventos/jobs idempotentes; não depender de um gerente abrir a tela de IA. Trate corridas canceladas, decisão não aplicada, amostra incompleta e desfechos posteriores. Consulta de aprendizado não deve virar agregação histórica pesada no snapshot do mapa.

Apresente previsto versus observado, erro e cobertura dos intervalos quando existirem. Não declare economia causal só comparando uma simulação com o realizado. Sem amostra, a entrega desta etapa é infraestrutura funcional e piloto preparado, não modelo calibrado em produção.

## 21. Matriz transversal: destino também faz parte da correção

Preencha esta matriz com caminhos reais, eventos/queries e testes. Ausência de consumidor deve ser justificada; não omitir módulos para fechar a tabela.

| Fato | Destinos a verificar | Prova decisiva |
|---|---|---|
| Pedido aceito de cada origem | Pedidos, produção, entrega, cliente, reserva/financeiro aplicáveis | Pedido completo, origem e autoridade preservadas |
| Pedido pronto/agendado liberado | KDS/passe, fila, plano e portal quando pertinente | Elegibilidade real muda sem inventar prontidão |
| Corrida despachada | Central, portal, pedidos, cliente, integração | Mesma corrida, composição e próxima parada |
| A entregue | Pedido/itens, estoque no timing configurado, cliente A, central, portal, histórico operacional | Tudo correto ANTES de recolher; B ativa |
| Código liberado pela loja | Portal e guarda de conclusão | Atualiza durante digitação sem apagar campo ou manter bloqueio falso |
| Saldo pago na rua | Portal, conta, resumo, cliente e financeiro | Valor devido atual, sem cobrar duas vezes |
| Declaração alterada/dividida | Projeção autorizada, resumo, recibo | Origem do fato e parcelas preservadas, sem PSP fictício |
| Ocorrência aberta/resolvida | Portal, central, pedido e domínios afetados | Mesma ocorrência e instrução; desfecho não vira entrega falsa |
| Cancelamento/replano | Corrida, mapa, portal, pedido, cliente, financeiro/estoque/canal aplicáveis | Origem e caminho novos corretos; histórico intacto |
| Última entrega | Retorno/portal/mapa, pedidos/cliente, custódia | Volta pelo último ponto operacional válido, sem baixa |
| Retorno/recolhimento | Disponibilidade, caixa/custódia, histórico, recibo, portal | Um gesto normal e efeitos únicos; pendência encontrável |
| Permissão/credencial revogada | Canal, telas, comandos, caches | Nenhuma leitura/comando posterior indevido |
| Nova decisão Sinapse | Doca, cozinha/expedição, reserva e log | Mesmo plano/versionamento, aplicação demonstrada |
| Resultado real da corrida | Outcomes, métricas e revisão da recomendação | Horário físico, não caixa, e observação idempotente |

Teste o consumidor com perfil realista de permissão. Um usuário que só vê cozinha pode nunca receber um evento na sala `delivery.view`; corrigir o produtor da entrega não basta. Também não permita que frontend contorne essa diferença assinando salas para as quais não tem acesso.

Campos/DTOs atualizados exigem parsers, schemas, API client, seletores, stores, enums/traduções, badges, filtros, impressões, exportações e testes. Não conclua a tarefa com `as any`, parser permissivo indiscriminado ou componente exibindo dados inventados para screenshots.

## 22. Segurança, migração e convivência de versões

Conserve tenant/filial em todas as consultas, workers e comandos. Valide autorização dentro da fronteira de domínio, não só no botão. Exija permissões financeiras específicas em `Recolher`; elas não são herdadas de `delivery.dispatch`. Ocorrência e declaração não concedem capacidade de estorno.

Não usar IDs sequenciais expostos como substituto de credencial. Mantenha revogação, expiração, rate limit, allow-lists e redaction de logs. Eventos e relatórios de performance não carregam endereço, token, código ou payload financeiro completo desnecessário.

Migrations aditivas, com backfill testado, índices adequados e estratégia de expansão/contração. Use bancos descartáveis autorizados; não altere produção. Corrida em andamento precisa de uma geração de workflow definida, evitando duplo escritor entre versão antiga e nova.

O frontend antigo pode continuar lendo uma projeção compatível ou receber instrução recuperável de atualização. Comando antigo que não distingue tentativa não deve atingir tentativa nova. Endpoints legados devem delegar ao núcleo adequado ou recusar transição incompatível com código explicado, sem quebrar todas as corridas legadas indiscriminadamente.

Inclua a recuperação de entregas físicas já aceitas mas com efeitos operacionais pendentes antes desta V3. Faça dry-run com relatório: o que está comprovado, quais movimentos já existem e o que será aplicado. Nunca refazer consumo para todo histórico nem reescrever horários físicos para fazer métricas fechar.

Plano de rollback preserva fatos, razão financeira e idempotência. Não prometer rollback simples para código antigo que não entende as novas garantias. Quando necessário, manter leitor compatível/desabilitar somente novos comandos e concluir corridas em andamento com a geração apropriada.

O modo de performance não muda feature flags. Modo assistido não habilita pagamento ou logística externa. Falha de ambiente, CI indisponível ou conta sem pagamento não autoriza ignorar testes, gates ou validação de migração. Execute equivalentes locais disponíveis e declare exatamente o que não rodou.

## 23. Execução por incrementos, sem reescrita nem falso fechamento

Cada incremento tem produtor, contrato, persistência, eventos, consumidores, UX e teste próprios. Não distribua arquivos compartilhados a vários agentes sem dono dos contratos. Primeiro combine os tipos; depois paralelize frentes independentes.

| Ordem | Incremento | Condição mínima de encerramento |
|---|---|---|
| 1 | Baseline, achados reproduzíveis, contratos e matriz | Referência atual identificada; testes vermelhos ou risco delimitado |
| 2 | Conclusão física + propagação operacional | Pedido/estoque/cliente corretos antes de recolher; concorrência provada |
| 3 | Identidade/tentativa + sincronização/versionamento do portal | Sem regressão por GET antigo; canal privado e retomada testados |
| 4 | Pagamentos/ocorrências + fluxo móvel | Motoboy informa o fato com poucos passos; loja recebe exceção correta |
| 5 | Replanejamento e identidade no mapa | Cancelamento/ordem real não deixam origem fictícia; plano aplicado íntegro |
| 6 | Recibo financeiro + consumidores restantes | Link da corrida ao recibo/histórico/portal funciona de ponta a ponta |
| 7 | Otimização e refinamento visual integrado | Perfis e metas medidos; fluxo usável com teclado, movimento e carga |
| 8 | Dados/configuração/outcomes da Sinapse + aplicação de plano | Funcionalidade assistida integrada sem rotina paralela |
| 9 | Regressão, compatibilidade, aparelhos/parceiro quando disponíveis | Gates avaliados com evidência e bloqueios específicos |

Performance e design são trabalhados desde a primeira alteração; o incremento 7 concentra as provas finais. Não esperar a Sinapse para corrigir o portal. Não encerrar a execução após consertar apenas o primeiro bug.

Produza commits pequenos e revisáveis. Se a sessão atingir limites, deixe `retomada.md` com SHA, arquivos alterados, decisões, comandos reais, testes pendentes e próxima tarefa executável. Não entregue “100% concluído” para evitar registrar trabalho restante.

Novas dependências só com justificativa de necessidade, tamanho, manutenção e compatibilidade. Não acrescentar microserviço, broker ou app nativo para resolver um problema que a arquitetura existente pode atender. Reutilização não significa preservar um acoplamento demonstradamente errado.

## 24. Testes que encerram achados, e não apenas executam funções

Use os runners do repositório. Testes de texto/fonte são úteis como contrato de arquitetura, mas não substituem comportamento. “A função contém `runId`” não prova que uma tentativa antiga foi recusada; “o recibo existe” não prova que a tela financeira o apresenta.

Para concorrência, use banco real descartável e coordenação determinística entre conexões. Não provar transações concorrentes somente com mock de Prisma. Exercite controller, guards, validação, kernel HTTP, transação ambiente, serviço e eventos, não só método chamado manualmente.

Para portal, use rede controlada e navegador com interações reais. Teste GET atrasado, comando pendente, payload novo, mudança de sessão, link revogado e atualização enquanto digita. Prove que não houve mutação financeira pelo motoboy. Não mascarar todos os componentes difíceis no teste fim a fim.

Para perfis de navegação, API stubbed é válida para diagnosticar render e layout quando identificada. A prova integrada usa API e banco reais isolados; a prova de mapa usa motor real; a de parceiro usa sandbox autorizado; a física usa aparelho. Uma não é renomeada como outra.

Reavalie os 130 cenários herdados do Anexo B segundo o resultado exigido, não o nome do teste citado. Em especial: C06 exige efeito no momento correto; C05 exige restante e retorno corretos; U05 exige composição real da prévia; U22 exige tela financeira; P02/P04/P11/P28 exigem orçamento/resultado, não apenas arquivo de medição.

### 24.1 Registro por requisito

Implemente uma matriz verificável com dimensões separadas, por exemplo:

```json
{
  "id": "V3-PHY01",
  "requirement": "Conclusão do pedido e estoque aplicável antes do recolhimento",
  "implementation": "implemented",
  "integration": "integrated",
  "verification": "not_run",
  "acceptance": "not_evaluated",
  "evidence": [],
  "blockingReason": null
}
```

Esse JSON é somente modelo de registro, não resultado de teste. Use vocabulário fechado compatível: verificação executada/aprovada/reprovada/bloqueada e critério aprovado/reprovado/não avaliado. Não permitir que `medido` ou `implementado` conte automaticamente como aprovação. Evidência inclui comando real, SHA, cenário, ambiente e resultado.

Um gate agregado deve falhar quando um requisito obrigatório reprova, falta consumidor ou prova necessária não foi executada. Pode distinguir bloqueio externo de defeito, mas não pintar ambos de verde. Não alterar a política global de CI sem necessidade; acrescente validação local/CI compatível para este escopo.

### 24.2 Entrega final esperada do Claude Code

Entregue resumo do que mudou, caminhos/linhas, causa reproduzida dos bugs e testes que falhavam antes; matriz de produtores/consumidores; contratos e migrations; experiência completa do portal; recibo/histórico; prova de replanejamento; resultado da Sinapse assistida; relatório de performance comparável; capturas reais; comandos executados; resultados e bloqueios.

Separe explicitamente: implementado, integrado, testado, aprovado no critério, validado visualmente, medido em laboratório, validado em aparelho, validado com parceiro e validado em produção. Não alegar validação em produção sem acesso/execução autorizada. Nenhum número de arquivos, linhas, testes gerais ou “0 não iniciados” substitui aceitação dos requisitos.

**Critério central:** após o motoboy concluir A, a operação inteira pertinente conhece a entrega de A e a próxima tarefa, sem baixa do funcionário. A volta e o recolhimento são independentes da prova física do cliente. O portal é direto, atualizado e confiável; ocorrências têm saída; a central permanece responsiva sob o perfil testado; dinheiro, estoque e privacidade continuam corretos.

---

# Anexo A — testes adicionais V3

Cada linha abaixo é requisito de comportamento a implementar/testar, não afirmação de que um teste já existe ou passou. Os IDs não reutilizam a numeração V2. Casos podem compartilhar fixtures, mas precisam de assertions próprias sobre os resultados exigidos.


## A.PHY — conclusão física e estoque

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-PHY01 | Entreguei em pedido público com ON_ITEM_DELIVERED | Antes de recolher: entrega, pedido/itens, consumidor operacional e movimento de estoque corretos; zero recebimentos novos por esse gesto. |
| V3-PHY02 | ON_BILL_CLOSED ou consumo já realizado na produção | Concluir fisicamente não antecipa o timing financeiro nem repete consumo anterior. |
| V3-PHY03 | Entrega física repetida com mesma chave e com outra chave | Uma conclusão por tentativa e um efeito por item; recibo/replay coerentes. |
| V3-PHY04 | Rollback da transação ambiente depois do handler | Nenhum evento de sucesso nem projeção confirmada de fato revertido. |
| V3-PHY05 | Fato aceito e efeito operacional temporariamente indisponível | Pendência explícita/durável e recuperação canônica; nenhuma entrega falsa, erro engolido ou estoque inventado. |
| V3-PHY06 | Duas conclusões/recolhimentos com ingredientes cruzados | Locks compatíveis, efeito único e comportamento de retry comprovado em Postgres real. |
| V3-PHY07 | Balcão, link público e canal com autoridade distinta | Conclusão e eventos adequados a cada origem, sem assumir controle de estoque/conta do parceiro. |
| V3-PHY08 | Reparar legado já entregue e ainda não concluído internamente | Dry-run explica elegibilidade; aplicação idempotente não duplica razão nem altera horários sem prova. |

## A.RUN — identidade, tentativas e percurso

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-RUN01 | Corridas distintas com entregador e horários coincidentes | runId mantém separação; adaptador legado não mistura registros ambíguos. |
| V3-RUN02 | Token duradouro com nova corrida | Credencial continua válida para a pessoa sem fazer uma viagem herdar estado, rascunho ou comando de outra. |
| V3-RUN03 | Nova tentativa do mesmo deliveryId | A intenção antiga é recusada para a nova tentativa, sem bloquear a nova intenção legítima. |
| V3-RUN04 | A entregue antes/depois do plano | B inicia pelo fato aceito, sem espera artificial, salto ao fim ou dependência do caixa. |
| V3-RUN05 | B entregue antes de A | Próxima ação e retorno usam execução/origem corretas; maior timestamp sozinho não aprova geometria. |
| V3-RUN06 | Cancelar B em loja→A→B→C | Plano revisado liga o restante ao ponto operacional correto, sem linha residual partindo de B. |
| V3-RUN07 | Cancelar a última ou todas as paradas restantes | Volta/mercadoria/ocorrência representadas sem afirmar visita aos destinos cancelados. |
| V3-RUN08 | Aplicar prévia enquanto muda endereço, prontidão ou vínculo | Conflito recuperável; nenhum plano parcialmente aplicado ou composição diferente em silêncio. |
| V3-RUN09 | Filtro oculta parada concluída e mapa faz culling | Dados da corrida continuam íntegros; mesma próxima perna após F5 e nos dois motores. |

## A.SYN — sincronização do portal e consumidores

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-SYN01 | GET antigo termina após POST de conclusão | Visão nova e próxima parada permanecem; teste reproduz a ordem adversa explicitamente. |
| V3-SYN02 | GET retorna durante POST pendente | Não apaga activeCommand/busy nem libera segundo envio incompatível. |
| V3-SYN03 | GET iniciado depois lê réplica atrasada | Revisão operacional, e não apenas requestId local, impede regressão. |
| V3-SYN04 | Evento ocorre entre snapshot e assinatura | Cursor/buffer/releitura recupera sem perder a mudança. |
| V3-SYN05 | Loja libera código enquanto o campo está focado | Capacidade atualiza sem perder nó, rascunho, seleção ou teclado; nenhuma espera de 60 s obrigatória. |
| V3-SYN06 | Pagamento/cancelamento chega durante digitação | Mudança crítica aparece; intenção velha não confirma valor/alvo novo. |
| V3-SYN07 | Revogação com stream aberto e sem novo clique | Canal perde acesso, dados privados são limpos e não chega novo payload protegido. |
| V3-SYN08 | Resposta de credencial/filial anterior chega depois da troca | Nada da sessão anterior reaparece em DOM, store, mapa ou worker. |
| V3-SYN09 | Somente GPS muda | Revisão de posição não invalida resumo monetário, pedido, permissão ou geometria estável. |
| V3-SYN10 | Central, KDS, cliente e portal abertos com permissões distintas | Cada um recebe somente o que precisa e converge para o mesmo fato operacional pertinente. |
| V3-SYN11 | Worker/socket cai e volta após eventos perdidos | Fatos/efeitos recuperados por mecanismo durável; sem replay de animações antigas. |
| V3-SYN12 | Volta de Maps/Waze e bfcache repetidos | Operação atual reidratada, um canal ativo, timers limitados e nenhum callback antigo alterando estado. |

## A.CMD — comandos e prova da porta

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-CMD01 | Timeout após commit de Concluir entrega | Recibo recuperado; não criar segunda intenção nem dizer que definitivamente falhou. |
| V3-CMD02 | Mesma intenção reenviada | Mesma chave e corpo imutável, mesma tentativa e efeito único. |
| V3-CMD03 | Pagamento/rascunho alterado com intenção ainda incerta | Novo conteúdo não substitui envelope em voo; desfecho anterior é reconciliado primeiro. |
| V3-CMD04 | Código correto seguido de falha no envio da conclusão | Estado intermediário explícito e retry seguro; não contar outra tentativa nem concluir outro alvo. |
| V3-CMD05 | Código errado, replay do envio e nova tentativa legítima | Replay não consome de novo; erro novo pode ser corrigido sem ficar preso em recibo antigo. |
| V3-CMD06 | Digitar sexto dígito sem gesto de concluir | Nenhuma entrega física automática. |
| V3-CMD07 | Trocar de parada enquanto o comando anterior responde | Resultado aplicado ao alvo original; não disparar ou anunciar entrega da nova parada. |
| V3-CMD08 | Dois dispositivos concluem a mesma tentativa com chaves diferentes | Invariante de domínio impede dois fatos/efeitos; ambos recebem estado recuperável. |

## A.PAY — pagamentos e custódia

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-PAY01 | Cliente escolheu cartão e pagou Pix na porta | Alteração permitida pela política é declarada e chega ao resumo sem reclassificação duplicada no retorno. |
| V3-PAY02 | Pagamento dividido em dinheiro + eletrônico | Parcelas exatas, espécie separada e recebimento/declaração identificados por origem. |
| V3-PAY03 | Pagamento parcial | Entrega física aceita e saldo/pendência corretos; não completar a diferença como receita ou desconto. |
| V3-PAY04 | Entregue e não recebeu pagamento | Ocorrência explícita; zero quitação fictícia; funcionário recebe a pendência contextual. |
| V3-PAY05 | PIX_ONLINE escolhido, mas não liquidado | Não exibir Já pago apenas pela intenção. |
| V3-PAY06 | Pagamento online comprovado durante preparação do comando | Saldo e resumo atualizam; intenção antiga não vira cobrança duplicada nem declaração alterada em silêncio. |
| V3-PAY07 | Dinheiro efetivamente recebido e pagamento online posterior | Ambos os fatos preservados; conciliação/estorno pelo domínio correto, sem apagar evidência. |
| V3-PAY08 | Fundo 30; A=70; nota100; troco30; B=50 pré-pago | Custódia100, receita em espécie70 e fundo30 separados; pré-pago não entra de novo na gaveta. |
| V3-PAY09 | Meio proibido para a loja/canal ou payload inválido | Recusa autorizada e legível; nenhum enum permissivo para contornar a política. |
| V3-PAY10 | Valor monetário muda durante pointerdown/submit | Ação fica vinculada à intenção/versão vista; não confirma novo valor por acidente. |

## A.INC — ocorrências e retorno com mercadoria

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-INC01 | Cliente ausente | Ocorrência ligada à tentativa chega à central e portal mostra acompanhamento, não só toast. |
| V3-INC02 | Endereço incorreto | Correção e replanejamento autorizados atualizam portal e mapa; histórico anterior permanece. |
| V3-INC03 | Mercadoria deve voltar | Retorno permitido pelo desfecho apropriado sem marcar a parada como entregue. |
| V3-INC04 | Loja envia instrução | Motoboy vê a mesma ocorrência/instrução; enviado, recebido e visto não são confundidos. |
| V3-INC05 | Mesma ocorrência reenviada por rede | Um registro por intenção e nenhuma avalanche de alertas. |
| V3-INC06 | Ocorrência pede estorno ou ajuste de estoque | Encaminha ao domínio autorizado; portal não recebe poderes financeiros. |
| V3-INC07 | Pessoa retorna com acerto pendente | Presença correta, pendência encontrável e liberação conforme política explícita. |

## A.UX — interface e interação do portal

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-UX01 | Primeira dobra em 360×800 com tarefa ativa | Endereço, navegação e ação útil possuem hierarquia clara; dados secundários não dominam. |
| V3-UX02 | Endereço/nome/observação longos | Informação essencial acessível sem texto microscópico ou corte de valor. |
| V3-UX03 | Teclado virtual, IME, autofill e novo snapshot | Campo/nó/caret preservados; CTA e erro não ficam encobertos. |
| V3-UX04 | Portal recebe GPS/estado de conexão | Não substitui toda a raiz nem remonta formulário/mapa sem necessidade. |
| V3-UX05 | Concluir A com movimento habilitado e reduzido | B disponível imediatamente após confirmação; animação não segura a ação nem o relógio. |
| V3-UX06 | Evento de fundo muda a fila enquanto há foco | Sem roubo de foco/scroll nem botão de outra parada embaixo do dedo. |
| V3-UX07 | Leitor de tela e teclado | Resultado e próxima tarefa anunciados sem narrar todos os segundos ou substituir a lista inteira na região viva. |
| V3-UX08 | Retorno, recolhido e acerto pendente | Textos distinguem entrega, presença e dinheiro; não ressuscitam confirmação redundante de entrega. |
| V3-UX09 | Tema claro/escuro e texto ampliado | Legibilidade e semântica equivalentes; nenhum componente indistinguível. |
| V3-UX10 | Central em zoom 200% e portal em 320 px | Controles textuais operáveis, sem bloqueio global por largura mínima ou sobreposição de cabeçalho. |

## A.FIN — recibos e histórico

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-FIN01 | Recolher normal depois da conclusão física | Um gesto, um comando canônico e um conjunto de efeitos financeiros; não refaz pedido/estoque. |
| V3-FIN02 | Abrir recibo depois de corrida sair do snapshot | Consulta funciona pelo identificador persistente; histórico financeiro e central mostram mesmo registro. |
| V3-FIN03 | Acerto posterior à contagem inicial | Preserva contagem/motivo originais e mostra revisão sem reescrever a história. |
| V3-FIN04 | Tudo pré-pago e caixa fechado | Fechamento operacional sem recebimento fictício ou exigência indevida de espécie. |
| V3-FIN05 | Caixa fechado com valores a acertar | Retorno registrado e pendência financeira acessível; nenhum falso SETTLED. |
| V3-FIN06 | Resumo visto no portal versus resumo da central | Mesma projeção canônica limitada por permissão; nenhuma calculadora paralela divergente. |
| V3-FIN07 | Ganhos do motoboy e dinheiro da loja | Remuneração calculada/paga e custódia não se misturam nem se compensam sem política. |

## A.PER — desempenho e resiliência

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-PER01 | Confirmar despacho no pico, parado e em movimento | Busy localizado; trace e input→paint dentro do orçamento no perfil declarado. |
| V3-PER02 | Rajada de GPS de muitos entregadores | Atualização pequena, sem refetch/hashing de toda a geometria ou relatórios. |
| V3-PER03 | Mil paradas sintéticas | Custo visual/DOM limitado; contadores completos, busca correta e desvio documentado se houver. |
| V3-PER04 | Mapa e portal por 30 min com eventos | Sem retenção sustentada não explicada; medições em estados comparáveis. |
| V3-PER05 | 20 ciclos de abertura/fechamento e troca de motor | Sem listeners, timers, contexts, workers ou nós privados abandonados. |
| V3-PER06 | Geometria curva e teto menor que conjunto de âncoras | Não perder destinos; desenho e distância financeira permanecem domínios separados. |
| V3-PER07 | Hover, tema, contador e mudança financeira | Zero recriação rotineira do mapa; atualização localizada. |
| V3-PER08 | Mapa WebGL/SDK/chunk realmente indisponível | Central textual continua; fallback não entra em ciclo e nada confirma sucesso falso. |
| V3-PER09 | Modo completo versus leve no mesmo hardware | Melhora ou desvio demonstrados por medição, sem retirar fatos/ações. |
| V3-PER10 | Aba oculta por 5 min e volta | Sem replay de frames; snapshot atual e origem do GPS/estimativa identificados. |
| V3-PER11 | Solver em carga e plano obsoleto retornando tarde | UI/API de comandos responsivas; resultado obsoleto descartado. |
| V3-PER12 | Benchmark antes/depois do motor real | Mesma metodologia, cinco rodadas mínimas e métricas distintas de rede, paint, frame e memória. |

## A.AI — completar as ligações da Sinapse

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-AI01 | Matriz com mão única e trechos inacessíveis | Custos direcionais respeitados; nulo não vira zero; oráculo pequeno confere viabilidade. |
| V3-AI02 | Roteador indisponível/cota esgotada | Fallback rotulado e operação manual preservada; nenhum retry ilimitado. |
| V3-AI03 | Configurar capacidades distintas por entregador | Cadastro realmente altera o plano e aparece com unidade/limite compreensíveis. |
| V3-AI04 | Previsão de pronto vencida e motoboy ainda na rua | Não oferecer despacho como se prontidão/presença tivessem sido observadas. |
| V3-AI05 | Perfil de embalagem/qualidade cadastrado | Entrada chega ao planejador e muda a avaliação aplicável; sem arrays vazios permanentes. |
| V3-AI06 | Sem amostra de qualidade | UNKNOWN/regra configurada e limites explícitos, sem temperatura ou percentual inventados. |
| V3-AI07 | Aplicar sugestão versus atribuição manual concorrente | Mesmas invariantes de reserva/saída; sem meia composição aplicada. |
| V3-AI08 | Prévia aceita e corrida efetivamente despachada | IDs, ordem, entregador, plano e geometria correspondem ao aprovado, não só registro ACCEPTED. |
| V3-AI09 | Duas filiais com modos diferentes e kill switch global | Configuração isolada; nenhuma automação comercial/financeira ligada por acidente. |
| V3-AI10 | Corrida termina ou é cancelada | Outcome idempotente liga decisão a fatos/ausências corretos e horário físico, não recolhimento. |

## A.MIG — implantação e contratos

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| V3-MIG01 | Frontend antigo durante corrida V3 | Compatibilidade ou recusa recuperável; nenhuma mutação ambígua em tentativa nova. |
| V3-MIG02 | Uma corrida em andamento atravessa rollout | Uma geração de workflow é autoridade; sem duplicação de estoque/dinheiro. |
| V3-MIG03 | Migrations e backfill repetidos | Dry-run e execução isolada idempotentes, sem alterar fatos históricos indevidamente. |
| V3-MIG04 | Rollback com novos fatos já gravados | Leitor/fluxo compatível preserva atendimento e razão; não apaga eventos/recibos. |
| V3-MIG05 | Atualização em tenant/filial distintos | Nenhum vazamento por cache, stream, worker, recibo ou consulta cruzada. |
| V3-MIG06 | Fonte externa indisponível para validação | Gate específico bloqueado e motivo registrado, não aprovado por mock. |
| V3-MIG07 | Matriz de conclusão inclui critério reprovado ou não executado | Resumo agregado não declara tudo concluído; evidência e aceitação são dimensões distintas. |


---

# Anexo B — os 130 cenários herdados da V2

Esta tabela preserva o resultado exigido no roteiro V2 fornecido pelo usuário, sem alegar que ele já foi aprovado. Os IDs recebem prefixo `V2-` para não colidir com testes internos ou novos. **Não basta copiar o status da matriz antiga:** relacione cada linha a uma prova que exercita de fato o resultado, incluindo momento do efeito e consumidor de destino.

A implementação que já cumpre um cenário deve ser mantida e revalidada conforme o risco do diff, não reescrita por causa da tabela. As regras de segurança, identidade, timing, replanejamento e comprovação desta V3 esclarecem os resultados genéricos abaixo. Testes que codificam o fluxo antigo precisam ser substituídos pelo contrato novo com justificativa; nunca apenas apagados.

| ID herdado | Cenário | Resultado exigido |
|---|---|---|
| V2-A01 | Duas paradas; A entregue pelo portal | A→B ativa sem baixa, sem F5 e sem escrita indevida de dinheiro. |
| V2-A02 | A entregue antes/depois do previsto | Próxima perna reancorada ao fato aceito, sem espera artificial ou salto ao fim. |
| V2-A03 | Três paradas | Loja→A→B→C→loja, uma pessoa e uma entidade móvel. |
| V2-A04 | Só `Cheguei` em A | Espera de atendimento; não declarar entrega nem pular automaticamente para B. |
| V2-A05 | Última entrega realizada | Retorno estimado iniciado sem acerto financeiro. |
| V2-A06 | ETA de ida/volta vencido | Não inventar entrega, retorno ou recebimento. |
| V2-A07 | Primeira parada oculta por filtro | Corrida e origem da perna seguinte preservadas. |
| V2-A08 | F5, reconexão, outro tablet | Mesmo estado e relógio reconstruídos do servidor. |
| V2-A09 | Mapbox indisponível | Fallback mantém contrato operacional e simulação coerentes. |
| V2-A10 | GPS atual, velho e depois ausente | Rótulos corretos, sem moto duplicada ou promoção de estimativa a observação. |
| V2-A11 | Dois tablets observando | Ambos convergem após a mesma ação do portal. |
| V2-A12 | Respostas/eventos fora de ordem | Estado terminal não regride; lacunas recuperadas. |
| V2-B01 | Corrida com valores conhecidos | Um despacho e um recolhimento; nenhuma baixa por parada. |
| V2-B02 | Recolhimento normal | Sem modal extra de confirmar retorno/valor já exibido. |
| V2-B03 | Duplo clique/timeout após commit | Um recibo e um conjunto de efeitos financeiros. |
| V2-B04 | Dois operadores, chaves diferentes | Invariante impede segundo recolhimento. |
| V2-B05 | Recolhimento concorre com caixa/pagamento | Saldo e caixa coerentes; conflito/recuperação sem duplicação. |
| V2-B06 | Todos os pedidos pré-pagos | Não criar recebimento na porta nem espécie inexistente. |
| V2-B07 | Fundo de troco do exemplo | Recolher 100; venda em dinheiro 70; fundo 30 separado. |
| V2-B08 | Pagamento parcial/online durante a viagem | Saldo atual, sem dupla cobrança, resumo atualizado. |
| V2-B09 | Cartão/Pix externo não comprovado | Não virar dinheiro físico nem confirmação de provedor inventada. |
| V2-B10 | Diferença real | Exceção auditada; não ajustar receita para fechar valor. |
| V2-B11 | Caixa fechado | Presença física não some; acerto pendente explícito, sem falso sucesso financeiro. |
| V2-B12 | Duas corridas do mesmo motoboy | Recolher uma não mexe na outra. |
| V2-C01 | Pedido do balcão/link/iFood | Origem, modalidade, financeiro e logística preservados em cada caminho. |
| V2-C02 | Agendado futuro | Não preparar/despachar antes da política/janela correta. |
| V2-C03 | Pedido ainda na cozinha | Não embarcar como pronto; explicar por que ficou. |
| V2-C04 | Endereço alterado após prévia | Plano invalidado/revisado, sem aplicar rota velha. |
| V2-C05 | Parada cancelada/entrega frustrada | Remanescente e retorno corretos; estorno no domínio apropriado. |
| V2-C06 | Entrega física versus estoque | Pedido/cliente atualizados e um efeito de estoque configurado, não dois. |
| V2-C07 | Reserva com motoboy ainda na rua | Não reportar chegada à origem; não despachar segunda corrida simultânea. |
| V2-C08 | Entregador externo ativo | Sem atribuição conflitante da frota própria. |
| V2-C09 | Worker parado por mais de 15 minutos | Intenções não processadas recuperáveis, sem recriar comandos proibidos. |
| V2-C10 | Volume superior a 200 transições | Sem perda/fome por janela ou lote fixo. |
| V2-C11 | Parceiro aceitou, resposta se perdeu | Reconciliação impede contratação duplicada. |
| V2-D01 | Token de outra pessoa/filial/tenant | Nenhuma leitura ou comando fora do alcance. |
| V2-D02 | Link revogado e comando offline antigo | Rejeitado; não atinge corrida/tentativa nova. |
| V2-D03 | Código correto/errado/limite/retry | Contagem e autorização corretas, sem bypass por baixa ou retorno. |
| V2-D04 | Troca de filial/sessão | Nenhum dado ou cache da anterior exibido. |
| V2-D05 | Cliente público | Não vê dados ou percurso que revelem outros clientes. |
| V2-E01 | Matriz dirigida com mão única | Ordem calculada respeita custos assimétricos. |
| V2-E02 | Capacidade/prazos/produção | Plano viável ou impossibilidade explicada; nunca violação silenciosa. |
| V2-E03 | Prefixo já executado | Histórico intacto e restante atualizado por plano versionado. |
| V2-E04 | Sem dados/roteador/timeout | Fallback honesto e operação manual preservada. |
| V2-E05 | Plano expirado/duas aceitações simultâneas | Revalidação/reserva impede superalocação. |
| V2-E06 | Previsão versus promessa | Atraso não desaparece por reescrever o compromisso original. |
| V2-E07 | Qualidade sem amostra | Regra/configuração ou indisponível, nunca estatística fictícia. |
| V2-F01 | Clientes antigos e novos | Contratos compatíveis durante atualização e corrida em andamento. |
| V2-F02 | Regressão visual e acessibilidade | Estados legíveis, foco/zoom preservados, ambos os temas e movimento reduzido. |
| V2-F03 | Carga representativa | Métricas registradas; sem tempestade de consultas/eventos/chamadas pagas. |
| V2-U01 | Primeira abertura com API lenta | Estrutura estável; nenhum zero/vazio falso; controles independentes do mapa. |
| V2-U02 | Vazio confirmado versus consulta falha | Mensagens e ações diferentes, sem “fila limpa” enganosa. |
| V2-U03 | Corrida com duas/três paradas | Um card principal e uma linha da corrida; unidade de contagem explícita. |
| V2-U04 | Pronto, cozinha e reserva futura | Motivos úteis na fila sem misturar prontidão com presença do motoboy. |
| V2-U05 | Despacho com composição conhecida | Mesmos pedidos da prévia; ação contextual sem ritual de modais. |
| V2-U06 | Recolhimento normal | Resumo correto no card e um gesto; sem confirmar valor/retorno de novo. |
| V2-U07 | Valor muda durante a interação | Gesto não confirma silenciosamente uma versão que não foi apresentada. |
| V2-U08 | Lista reordena durante pointerdown | Clique continua associado à mesma corrida, nunca à vizinha. |
| V2-U09 | Card selecionado recebe atualização | Seleção, foco, expansão e scroll úteis preservados. |
| V2-U10 | Cards/valores/endereços longos | Sem corte de valores ou endereço essencial; acesso ao texto completo. |
| V2-U11 | Seleção mapa↔lista | Destaque bidirecional correto, sem avalanche de navegação. |
| V2-U12 | Pan manual após acompanhar | Câmera deixa o operador no controle; novo GPS não o arrasta de volta. |
| V2-U13 | Inspetor e bottom sheet | Não escondem CTA/foco ou pino selecionado; sem modais empilhados. |
| V2-U14 | Teclado e leitor de tela | Ações, abas e alternativas ao mapa acessíveis; sem anúncio a cada segundo. |
| V2-U15 | Temas claro/escuro | Contraste e semântica equivalentes; componentes não ficam indistinguíveis. |
| V2-U16 | Tablet e notebook baixo | Controles confortáveis e CTA acessível sem compressão extrema. |
| V2-U17 | Celular, teclado virtual e zoom 200% | Sem rolagem horizontal indevida, botão encoberto ou foco aprisionado. |
| V2-U18 | Motoboy entrega A | Portal mostra B e próxima ação sem depender de intervenção na central. |
| V2-U19 | Portal com rede ruim | Pendente/confirmado/recusado claros; rascunho seguro e recuperação. |
| V2-U20 | Cliente acompanha entrega concluída | Vê seu fato físico sem esperar dinheiro; nenhum dado de outra parada. |
| V2-U21 | KDS/expedição recebem previsão | Recomendações compactas e verdadeiras, sem reordenar tudo por tick. |
| V2-U22 | Histórico/caixa após recolhimento | Mesmo recibo, dinheiro e significado de estados das outras telas. |
| V2-U23 | Busca local de pedido/telefone | Não vira consulta externa de endereço nem demora para mostrar a tecla. |
| V2-U24 | Plano Sinapse expirado/incompleto | Condição explícita; aplicação não usa plano velho ou benefício fictício. |
| V2-M01 | Refetch sem mudança | Não reproduz entrada da lista, pisca contador ou remonta mapa. |
| V2-M02 | Entrega A antes/depois da previsão | B inicia no fato aceito mesmo durante a transição visual de A. |
| V2-M03 | Animação interrompida/desativada | Comando e propagação continuam corretos; não dependem de transitionend. |
| V2-M04 | Última entrega | Volta estimada correta, não antes e não condicionada ao recolhimento. |
| V2-M05 | Falha do recolhimento | Nenhum check/arquivo de sucesso falso; mantém contexto e recuperação. |
| V2-M06 | Sucesso do recolhimento | Um feedback curto após commit; recibo acessível e foco estável. |
| V2-M07 | Preferência de movimento reduzido | Mesmas ações/dados, sem voo, deslocamento ou loops decorativos dispensáveis. |
| V2-M08 | Troca rápida de seleção | Movimento anterior cancelado; não acumula câmeras/transições. |
| V2-M09 | GPS recente→velho→novo | Sem duplicar moto, inventar percurso ou animar lacuna como observação. |
| V2-M10 | Aba suspensa e retomada | Mostra agora; não reproduz minutos de movimento/sons atrasados. |
| V2-M11 | Card saindo durante interação | Não deixa alvo fantasma nem manda ação para outra corrida. |
| V2-M12 | Inspetor abre/fecha | Movimento suave sem resize do canvas em cada frame e sem roubo de gesto. |
| V2-M13 | Dinheiro atualiza | Valor exato e final legível, sem números intermediários no CTA financeiro. |
| V2-M14 | Eventos duplicados | Efeito/som/háptico não se repete e não gera mutação extra. |
| V2-M15 | Moto e rótulo no motor do mapa | Efeitos internos não quebram transform/posição do wrapper do SDK. |
| V2-M16 | Teste visual e teste temporal | Screenshots determinísticos separados da prova real de movimento habilitado. |
| V2-P01 | Baseline antes/depois | Mesmo build/profile/carga; dados e metodologia registrados. |
| V2-P02 | Pico com pan/zoom e GPS | Fluidez e tempo dos controles medidos; não validar só mapa vazio. |
| V2-P03 | Buscar enquanto o mapa move | Digitação responsiva e nenhuma geocodificação por tecla local. |
| V2-P04 | Despachar/recolher com mapa ocupado | Feedback e versão corretos dentro dos orçamentos definidos. |
| V2-P05 | 30 min de operação | Sem crescimento sustentado de recursos, degradação contínua ou fila de frames. |
| V2-P06 | 20 montagens/desmontagens | Sem mapas, contextos, workers/listeners/timers abandonados. |
| V2-P07 | GPS sem mudança de rota | Não reconstrói geometria completa, plano, financeiro ou histórico. |
| V2-P08 | Tick do ETA | Não rerenderiza toda a página nem atualiza source cartográfica. |
| V2-P09 | Hover/seleção | Atualização localizada; sem nova source/layer por alvo. |
| V2-P10 | Fonte dinâmica | Atualização limitada e versionada; `setData` não reenvia todas as rotas por frame. |
| V2-P11 | Mil paradas sintéticas | DOM/render limitado, lista acessível e contadores completos. |
| V2-P12 | Rotas com muitos vértices | Simplificação/indexação comprovadas; emendas e origem preservadas. |
| V2-P13 | Simplificação visual | Não altera valor cobrado, remuneração ou distância canônica. |
| V2-P14 | Muitos motoboys | Um agendador próprio por superfície; sem rAF/timer por card. |
| V2-P15 | CPU-bound no planejador | Não trava o render nem a API de comandos; limite e cancelamento testados. |
| V2-P16 | Worker entrega plano obsoleto | Resultado descartado por versão; não sobrescreve plano atual. |
| V2-P17 | Rajada de eventos | Coalescência não perde fatos nem deixa atualização eternamente no debounce. |
| V2-P18 | Snapshot atrasado após evento novo | Sem regressão física/financeira ou reaparecimento de rota velha. |
| V2-P19 | Mudança financeira isolada | Não reinicializa mapa, geocodifica ou recalcula todas as rotas. |
| V2-P20 | Troca de tema | Zero recriação rotineira do mapa; cores corretas sem vazamento de recursos. |
| V2-P21 | Abrir doca/inspetor repetidamente | Sem tempestade de resize, layout thrashing ou tela branca. |
| V2-P22 | Sem intenção de câmera | Poll/GPS não acionam fitBounds/flyTo nem roubam navegação. |
| V2-P23 | Snapshot leve | Histórico e geometria estável não são repetidos desnecessariamente; bytes medidos. |
| V2-P24 | Portal recebe/envia posição | Não recalcula remuneração inteira por batida; escopo pequeno de atualização. |
| V2-P25 | CDN/tiles/estilo falham | Doca utilizável; aviso localizado e fallback sem retry infinito. |
| V2-P26 | Perda/restauração WebGL | Recuperação limitada e testada; somente um motor vivo. |
| V2-P27 | Automático detecta carga sustentada | Reduz custo visual com histerese sem alterar dados, dinheiro ou permissões. |
| V2-P28 | Modo leve | Mesmos comandos/fatos; melhora medida e modo registrado no benchmark. |
| V2-P29 | Aba oculta por 5 min | Trabalho visual pausado; volta com snapshot atual e sem replay de frames. |
| V2-P30 | Histórico de 10 mil registros | Paginação/agregação; não inflar carregamento/polling da central. |
| V2-P31 | Sessão/filial muda | Cache, workers, canvas e DOM não exibem dados anteriores. |
| V2-P32 | Vários componentes observam operação | Conexões/consultas compartilhadas; sem uma por cartão. |
| V2-P33 | Cálculo pesado de distância | Fora do frame/handler de interação; chamadas de provedor limitadas. |
| V2-P34 | Leitura de snapshot em carga | Queries/CPU medidos e N+1 evitável corrigido, sem remover validações. |
| V2-P35 | Long tasks e frame pacing | Trace identifica violações; média de FPS ou rAF sozinho não aprova. |
| V2-P36 | Responsividade versus rede | INP/interação e duração do comando separados; latência de rede não mascara bloqueio. |
| V2-P37 | Máquina de referência limitada | Execução física quando disponível; emulação não declarada equivalente a GPU real. |
| V2-P38 | Bundle/SDK | Carregamento sob demanda; nenhuma segunda biblioteca pesada sem justificativa. |
| V2-P39 | Telemetria de performance | Buffer limitado, sem log por frame e sem PII; overhead medido. |
| V2-P40 | Sem mapa, backend saudável | Fluxo válido segue pela lista; esse teste não substitui aprovação do mapa normal. |


---

# Referências de partida e fontes técnicas

## Repositório: evidência e pontos de investigação

As referências R abaixo apontam para a base `93831da3205cd30edcda1a34da87cbbedac19b73`. Caminhos são relativos a `restaurant-os`. O checklist e a documentação relatam evidência anterior; comentários podem envelhecer e precisam ser confrontados com o código/teste. Revalide contra o HEAD de trabalho antes de concluir qualquer diagnóstico.

| Ref. | Caminhos | Uso nesta V3 |
|---|---|---|
| R01 | `docs/reviews/entregas-v2-2026-09-26/checklist-mestre.md` e `matriz-rastreabilidade.md` | Pendências, diferença entre medição e aprovação e consumidores não fechados |
| R02 | `services/api/src/delivery/courier-link.service.ts` e `delivery.service.ts` | `reportDelivered`, `settleDeliveryWithin`, conclusão de pedido e consumo de estoque |
| R03 | `apps/web/src/components/delivery/geo-sim.ts` | `runKeyOf`, `groupRuns`, `planRuns`, `movementStart`, horários e geometrias |
| R04 | `apps/menu/src/courier/app.ts` e `state.ts` | Corrida de respostas, vida útil da tela, processamento e substituição da raiz |
| R05 | `apps/menu/src/courier/api.ts`; `services/api/src/delivery/courier-link-public.controller.ts` | Contrato do portal, credencial, intenção, idempotência e prova da porta |
| R06 | `apps/menu/src/courier/render.ts`, `model.ts`, `strings.ts`, `courier.css` | Hierarquia móvel, pagamentos, estados, linguagem e acessibilidade |
| R07 | `services/api/src/delivery/delivery-run.service.ts`, `delivery-run-collect.ts`, `delivery-run-return.ts` | Recolhimento, custódia, recibo e compatibilidade com caminhos legados |
| R08 | `apps/web/src/realtime/realtime-query-router.ts` e `delivery-query-invalidation.ts` | Consumidores, escopo de eventos e atualização estreita de posição |
| R09 | `docs/reviews/entregas-v2-2026-09-26/bench/ab-mesmo-momento/README.md` e `revisao-transversal.md` | Gargalos remanescentes, condições dos benchmarks e achados R4 |
| R10 | `docs/reviews/entregas-v2-2026-09-26/sinapse-chegada.md`; `services/api/src/core-ai/arrival/` e `routing/` | Matriz, configurações, qualidade, aplicação de plano e outcomes |

Para navegar pelas fontes, substitua `<caminho>` pelo caminho relativo da tabela:

```text
https://github.com/LuizDanielOliveira/MaWall/blob/93831da3205cd30edcda1a34da87cbbedac19b73/restaurant-os/<caminho>
```

Fonte dos critérios herdados: `CLAUDE_CODE_MAWALL_ENTREGAS_V2_UI_UX_MAPA_OTIMIZADO.md`, versão fornecida nesta conversa, seção 25. O anexo os incorpora para que esta execução não dependa de recuperar outra conversa.

## Documentação oficial consultada em 27/09/2026

As fontes abaixo explicam APIs e princípios; as metas numéricas, layouts, regras de produto e fixtures desta V3 são requisitos propostos do MaWall, não resultados já obtidos nem garantias dos fornecedores. Confira a versão instalada antes de utilizar recursos. Não atualizar todo o workspace para a versão mais recente por causa de uma página de documentação.

```text
[T01] Mapbox — modelo de desempenho; sources, camadas, vértices e feature state
https://docs.mapbox.com/help/troubleshooting/mapbox-gl-js-performance/

[T02] MDN — Page Visibility API e trabalho em páginas ocultas
https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API

[T03] PostgreSQL — locks explícitos e deadlocks; consultar também a versão implantada
https://www.postgresql.org/docs/current/explicit-locking.html

[T04] web.dev — Interaction to Next Paint: conceito, limites e medição
https://web.dev/articles/inp

[T05] MDN — server-sent events: conexão, eventos e recuperação
https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events

[T06] W3C — reflow e exceções do conteúdo espacial
https://www.w3.org/WAI/WCAG22/Understanding/reflow.html

[T07] Mapbox Matrix API — tempos/distâncias, assimetria e limites; não é geometria
https://docs.mapbox.com/api/navigation/matrix/

[T08] web.dev — animações CSS de alto desempenho
https://web.dev/articles/animations-guide
```

---

**Inicie pela reprodução da conclusão física sem recolhimento e da resposta GET atrasada do portal. Depois avance pelos incrementos, mantendo o checklist e as provas no repositório. O trabalho termina com os consumidores integrados e os critérios verificados, não com outro documento dizendo que tudo foi implementado.**
