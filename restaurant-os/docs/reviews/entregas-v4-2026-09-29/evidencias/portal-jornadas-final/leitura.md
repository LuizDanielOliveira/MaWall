# Resultado das jornadas complementares do portal

O conjunto original concluiu em **15:42:25 UTC**, após 471,5 s: 24 células completas com uma preparação excluída e cinco rodadas, mais seis jornadas separadas de falha/reconciliação. São 150 contextos. Os guardas funcionais passaram, os hashes permaneceram iguais e a limpeza de navegador, servidor e diretório próprio passou. `cleanup-processes.json` confirmou zero processos próprios restantes. Artefato medido: portal `73bcc5fb`; HEAD do checkout durante a execução: `3d8f30f6`, sem substituir o pin por um dist mais novo.

O maior p95 de resposta DOM entre os gestos locais de aba, código, meio e divisão foi **19,1 ms**. As entradas EventTiming efetivamente emitidas chegaram a **40 ms**, mas várias teclas não produziram entradas: continuam `null`. Não se usou ausência como zero nem como comprovação de orçamento. Os dados por gesto e latência estão em `medidas.md`, `resumo.json` e `resultados.json`.

No recibo, o texto de espera visível foi observado no DOM com p95 de **6,6 / 5,5 / 5,4 ms** em 0/800/3000 ms de API. Seu proxy rAF/canal foi **19,3 / 17,5 / 17,5 ms**; esse proxy não é prova de pintura. O conteúdo canônico chegou depois da resposta, sem valores antecipados. O maior p95 entre corpo de resposta e DOM nas células retidas foi **20,8 ms**, na abertura inicial da tarefa.

A instrução recebida do servidor e a abertura inicial são marcos de rede/DOM, sem gesto de entrada. Na rede de 3000 ms, a instrução levou até 6017,2 ms porque passa pelo canal de mudanças e pela leitura do snapshot; esse tempo não é comparado ao limite de resposta local de uma interação. O retorno pelo histórico confirmou `pageshow.persisted` nas 15 medidas, com revisão/endereço atualizados. Também houve um evento de foco local explicitamente emulado nas 15: isso não comprova alternância física com Maps/Waze.

As seis jornadas de falha mantiveram exatamente dois POSTs de entrega com chave/corpo idênticos e um único efeito: falha antes do efeito ou perda da resposta após o efeito, seguida da reconciliação explícita. Não houve POST de código nem superfície API desconhecida nesses casos. Essa fixture local não substitui a prova concorrente PostgreSQL, concluída separadamente na etapa 52.

## Apresentação medida separadamente

O conjunto `../portal-gestos-trace-final` concluiu em **15:49:02 UTC**, após 358,3 s, sem retry: 21 células completas, 126 contextos e **210/210 gestos com prova semântica completa**. Destes, 134 tiveram todos os endpoints apresentados; 120 alterações de valor tiveram apresentação ligada ao input; 76 interações contêm um keyup com `DoesNotNeedNextPaint`, mantido como endpoint sem nova pintura. Essas categorias se sobrepõem e não devem ser somadas como populações independentes.

O maior p95 de endpoint foi **39,313 ms**; a maior apresentação de mudança de valor foi **35,208 ms**. Navegar teve cinco provas em cada latência, com p95 **20,503 / 21,442 / 20,735 ms**. Esses percentis incluem overhead de tracing e não se misturam aos da execução original. Os nulos originais permanecem intactos. O método liga identidade do evento, grupo de renderização e apresentação exata, sem escolher um DrawFrame apenas próximo. Os 126 traces brutos somam 216.053.744 bytes, preservados na `.tmp` pré-declarada, com inventário/hash no resumo.

## Texto de espera do retorno

O seletor original reconhecia “Carregando” em um status, mas o retorno usa **Enviando…** no botão. Seus quinze campos de espera visível permaneceram nulos. A matriz fixa adicional em `../portal-retorno-feedback-final` concluiu em **15:51:28 UTC**, após 64,2 s, com três células completas e 18 contextos. O texto visível antes da resposta foi observado em **10,6 / 11,2 / 12,0 ms** no p95. O trace do mesmo gesto comprovou sua apresentação antes da resposta nas 15 medidas, com p95 **19,933 / 20,545 / 21,085 ms**. Uma intenção e um efeito por rodada; o retorno confirmado pela loja continuou ausente.

Todos os conjuntos passaram na limpeza e na comparação de hashes. São provas locais de Chromium no perfil declarado, com API sintética e janela coordenada sem cargas da equipe. Não são INP de campo, produção ou ensaio de aparelho físico. Os critérios que também dependem da central, de produção ou de validação física mantêm seus próprios limites.
