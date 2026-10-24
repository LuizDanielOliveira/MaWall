# Cardápio, Estoque e Central operacional

Esta entrega reorganiza as três telas para operar com listas grandes e manter as ações principais próximas do conteúdo. Não altera permissões, regras fiscais ou o protocolo de estorno.

## Cardápio

- Criar categoria e produto pelo topo; buscar categorias e navegar o catálogo em páginas de 40 produtos.
- Editar dados, mídia, composição, complementos e fiscal em abas. Painéis já visitados preservam o rascunho.
- Rodapé de gravação acessível; painel lateral em telas largas e camada nas menores, com foco e Escape.
- Buscar insumos em todas as páginas do servidor. Atualização remota da composição não substitui a edição local; conflito impede sobrescrever uma versão nova.
- Se a gravação falhar, manter os valores digitados e apresentar o erro.

## Estoque

- Listas compactas, busca, filtros, paginação e detalhe do insumo. Catálogo carregado integralmente por páginas, com recusa explícita de resultados inconsistentes.
- Movimentações paginadas no servidor; fornecedores e compras pesquisáveis.
- Conferência antes de receber compra; motivos, valores e rascunhos mantidos diante de erro.
- Operações indisponíveis quando faltam permissão, conexão ou informação confiável do servidor.

## Central operacional

- Fila paginada, busca, indicadores acionáveis, filtros em camada e detalhe com ações acessíveis.
- Detalhe disponível em larguras menores, sem ocultar filtros ou informações essenciais.
- Notas e motivos preservados durante atualização dos alertas, erro e mudança de largura.
- Destinos de cobrança, iFood e fiscal preservados; ações de estorno mantêm autorização e confirmação.

## Navegação e renderização

As mudanças de seção, travessias do histórico criadas no painel e recarregar protegem edições pendentes. A confirmação de descarte considera todos os editores abertos, incluindo abas ocultas. Comandos em andamento impedem duplicação e saída prematura. Voltar/Avançar preservam a sequência de entradas, inclusive ao atravessar mais de uma página. Entradas desconhecidas anteriores à sessão do painel mantêm o comportamento nativo do navegador.

A regra existente de largura mínima do shell continua válida. A comparação de telas usa dados simulados locais; a validação visual não representa homologação com dados de produção.

O salão 3D compartilha apenas vértices cujos atributos completos são idênticos em bits. Ordem dos triângulos, UVs, normais, cores, acabamentos e seleção permanecem preservados. Na mesa de referência com quatro cadeiras e quatro pessoas, os buffers passaram de 3.008.616 para 1.353.680 bytes (55% menos). É uma medição de armazenamento dos buffers desse cenário, não uma promessa de FPS ou redução equivalente na memória total.

## Mapa de Entregas

A troca entre claro e escuro atualiza cores no mapa existente, sem reenviar a geometria das rotas, zonas ou pinos leves. As configurações do SDK só são escritas quando mudam. Os marcadores preservam seus nós, foco, seleção, posição e rumo; o temporizador da animação continua no mesmo ciclo. As cores de preview, ensaio e pinos leves também acompanham o tema. A restauração do estilo ou contexto WebGL invalida o cache de pintura e reaplica a aparência.

No cenário de teste com 250 paradas e 60 entregadores, uma troca de tema passou de cinco para uma escrita de configuração, de 300 para 83 escritas DOM, de 66 para 56 pinturas e de 57.780 para zero bytes de geometria reenviados. Com 60 paradas e 15 entregadores, as pinturas passaram de 24 para 28 porque camadas antes desatualizadas agora recebem as cores corretas. Esses contadores medem trabalho solicitado ao SDK; não são medidas de FPS em hardware físico. Leaflet, resolução, nível de detalhe e cadência de movimento não foram reduzidos.

Os 144 testes focados e de regressão cobrem aparência, troca de tema durante movimento, câmera, ciclo de vida, recuperação de contexto, GPS, arraste, busca, foco e paleta. Typecheck e lint passaram antes da atestação consolidada.

A revisão de atualizações GPS encontrou reinícios desnecessários do ciclo de simulação: um índice de entregadores no Mapbox e a identidade do mapa de cores no pai do Leaflet mudavam a cada posição recebida. A derivação de cores agora depende dos IDs ordenados e do tema; a dependência sem uso foi removida do loop Mapbox. Dez atualizações sucessivas de GPS preservam os agendamentos, fase, posição, rumo e geometria; mudanças reais de tema, nome e veículo continuam refletidas.

No Leaflet, o agendamento deixa de chamar RAF entre passos úteis. A medição local com relógio virtual e SDK montado encontrou 60 callbacks RAF/s antes, contra oito timers/s no modo normal e quatro no modo leve depois. Os intervalos úteis medidos permanecem em 125/250 ms, com as mesmas quatro/duas escritas de posição por segundo; movimento reduzido usa um timer por segundo. Não há RAF adicional após o timer. Os cálculos continuam baseados em tempo absoluto, sem reduzir resolução, geometria ou detalhe visual. Visibilidade, arraste, retomada e descarte suspendem/retomam o ciclo; a correção também impede escrita durante arraste com movimento reduzido. Esses números medem callbacks e posição em teste local, não FPS ou consumo de GPU física.

### Localização pelo link do entregador

O link continua sendo a interface do entregador. Compartilhar localização permanece uma escolha explícita, separada do histórico de trajeto. Com o link visível e conectado, a leitura solicita alta precisão e uma posição nova; a cadência é de dez segundos em rota/retorno e trinta segundos nas demais etapas. Há somente uma leitura/envio em andamento. Ao ocultar a página ou perder conexão, o compartilhamento pausa; ao voltar, busca uma posição nova sem depender de recarregar. Respostas atrasadas não reativam consentimento ou uma sessão encerrada.

O servidor valida idade, precisão e ordem das amostras antes de atualizar o mapa. Uma escrita condicional impede que um envio antigo sobrescreva um novo, inclusive entre réplicas. A atualização ao vivo não depende do sucesso do histórico opcional. Links válidos têm cota própria, com um limite adicional por IP antes de consultar o banco; vários entregadores na mesma rede deixam de disputar a mesma cota de telemetria.

O painel visível expira uma posição após três minutos mesmo se polling/SSE falharem. Um único temporizador acompanha o próximo vencimento da frota; ao ocultar a aba ele é cancelado, e o retorno revalida imediatamente o horário original, sem ampliar o prazo nem tornar válido um carimbo futuro antes rejeitado. Os dados e a geometria sem mudanças mantêm suas referências. Mapa e ficha do entregador recebem a mesma projeção validada: GPS fresco não exige assinatura de relógio por segundo em cada ficha. Mapbox e Leaflet retomam a estimativa identificada como tal e aceitam o próximo GPS na mesma instância, preservando câmera e seleção. O horário mostrado corresponde à captura aceita, não à hora da resposta HTTP.

Os 79 testes focados do painel passaram, incluindo despacho, geometria recebida depois, dois pontos GPS sucessivos, expiração sem refetch e retomada em Mapbox e Leaflet montados. A prova com 500 entregadores verifica ausência de renderizações periódicas antes do próximo vencimento. Typecheck, lint, i18n, tokens e contratos de design passaram. São testes locais; não comprovam recepção de satélite, suspensão do navegador ou desempenho em aparelhos físicos.

No backend, 101 testes unitários distintos em nove suítes e dois cenários selecionados de integração PostgreSQL passaram. A integração exercita concorrência, amostra antiga/repetida, revogação e expiração, sem alterar estados financeiros. O banco de teste foi criado e removido pelo runner oficial. Typecheck API e lint dos dez arquivos alterados passaram. No portal, 241 testes focados passaram, incluindo visibilidade/bfcache, POST pendente, offline/online, revogação do consentimento e descarte de amostras; typecheck também passou. Contagens repetidas em rodadas posteriores não são somadas.

O build do portal passou. Quatro capturas locais de Ajustes (320/390 px, preferências clara/escura) não apresentaram overflow horizontal, cortes, erros de runtime ou controles sem nome. A paleta do portal permanece escura nas duas preferências, como antes. O harness exibe compartilhamento desligado: os estados de envio, retomada, pausa, offline e descarte foram exercitados nos testes de comportamento, mas não nessas capturas.

Um link web não garante GPS com Maps/Waze em primeiro plano, navegador encerrado ou tela bloqueada. A interface informa pausa/retomada e idade da última observação; o veículo estimado não representa localização medida. Não foi acrescentado aplicativo nativo nem mecanismo para contornar as permissões do aparelho.

Em 23/10/2026, o usuário autorizou manter somente o link e ajustar o teto de JavaScript do portal exatamente para 41.233 bytes Brotli, sem folga adicional. O candidato foi reduzido de 41.558 para 41.233 bytes; o incremento autorizado sobre o teto anterior de 41.039 é de 194 bytes (0,47%). É uma exceção limitada a esta entrega de GPS. Os limites da loja, entrada, CSS e fontes, o algoritmo de medição e a configuração de build permanecem inalterados.

Ainda exige validação em aparelhos físicos, com uma entrega de teste autorizada:

- iPhone/Safari e Android/Chrome: permitir localização precisa, ativar o compartilhamento e conferir no painel a posição e o horário de captura, sem sair da tela de Entregas.
- Com o link visível e conectado, deslocar o aparelho e confirmar novas posições; dar saída pelo fluxo normal e verificar que o mapa acompanha a mudança sem recarregar.
- Abrir Maps/Waze e voltar ao link: confirmar pausa e retomada de uma leitura nova. Não exigir continuidade enquanto o navegador estiver suspenso.
- Retirar a conexão, recuperá-la e revogar o compartilhamento: conferir estados, retomada apenas com consentimento ainda ativo e ausência de novos envios iniciados pelo link depois de desligar. Um envio que já estava em andamento pode terminar.
- Deixar a posição envelhecer por mais de três minutos: o mapa deve identificar a estimativa, sem apresentar o ponto antigo como GPS atual.

Este roteiro não foi executado em dispositivos físicos; os cenários automatizados não substituem essa evidência.

## Verificação

Verificações locais antes da atestação:

- Typecheck e build de produção do web aprovados; carregamento diferido dos painéis de composição/complementos/fiscal preservado.
- 37 cenários de edição do Cardápio aprovados, incluindo refetch, erro, conflito e mudança de largura. A execução separada de navegação, Estoque e fluxo do editor aprovou 16 testes; há sobreposição entre essas execuções, portanto os números não devem ser somados.
- Central operacional: oito cenários de comportamento aprovados; contratos de estorno e destinos de cobrança também verificados. O atalho do sino respeita o descarte da observação atual.
- Revisão independente corrigiu seleção em massa invisível após refetch e duplicação de entradas ao confirmar Voltar. Três testes de paginação e três de navegação aprovados; a travessia usa histórico real do JSDOM, além das fixtures de componentes.
- O smoke adicional em Chromium aprovou 12 checkpoints de histórico com rascunho em cada tema, incluindo Manter/Descartar, Back/Forward e travessia de duas entradas. A confirmação de descarte foi inspecionada em claro/escuro. Não houve `pageerror`. Houve um erro de console de CSP por tema causado pela reescrita do HTML pelo Kaspersky local: o arquivo distribuído e a resposta HTTP direta preservam a política correta; a resposta recebida pelo navegador contém fontes injetadas e um separador removido. A comparação foi preservada em `history-report.json`, e as rodadas finais em `history-light-report.json` e `history-dark-report.json`. Esses relatórios mantêm a falha do assert estrito de console vazio; aprovam o comportamento e não demonstram console limpo através do antivírus.
- Matriz de navegador com três telas, cinco tamanhos (390, 768, 900, 1366 e 1920 px) e dois temas: 30 casos aprovados. Em 390 px, o teste verifica a restrição existente do shell, não uma nova versão móvel da operação. Nos tamanhos operacionais, verifica ações, filtros, camadas, falha de gravação e preservação de rascunho. A revisão de pixels identificou e corrigiu cabeçalhos de editor encobertos e rolagem da página em tablet.
- Salão: 18 testes de indexação e renderização aprovados, incluindo atributos exatos, seleção e buffers da geometria real. A verificação do runtime encontrou 12 raízes de engine/addons isoladas; o smoke WebGL por software manteve o contexto e não apresentou erro de shader.
- Build e 1.571 contratos completos do menu aprovados, sem falhas ou testes pulados, com portal em 41.233 bytes Brotli e teto exatamente igual. A atestação reexecuta os limites sobre o commit final.
- Portal compilado: duas jornadas em Chromium, claro/escuro a 390 px, com 16 passos e dois campos digitados por jornada. Sem falhas de interação ou regressões do ratchet existente. O diálogo atual de navegação preserva Google Maps/Waze, nome acessível, foco e retorno do foco; painel/scrim concluem suas animações em 250/200 ms e não animam com movimento reduzido. O SHA256 do JavaScript permaneceu idêntico entre o smoke e o build final. Não é prova de GPS físico ou Safari.

A matriz pode ser repetida, após o build, com `node scripts/check-workspace-ui.mjs` na pasta `restaurant-os`. Instale Playwright no ambiente de teste ou indique seu pacote em `WORKSPACE_PLAYWRIGHT_PATH`. As capturas e o relatório ficam em `artifacts/menu-browser-quality/workspaces/`; usam fixtures locais, sem acessar uma loja real.

A atestação integral identifica a árvore exata aprovada e acompanha a PR. Testes locais e WebGL por software não certificam GPU física de Mac Intel, Apple Silicon ou iPhone. A entrega não publica o sistema nem ativa emissão fiscal.
