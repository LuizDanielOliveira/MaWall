# Navegar sem entrada emitida ao PerformanceObserver

As dez entradas ausentes da rodada original continuam `null`. Ausência não prova duração zero, nem prova que a duração ficou abaixo do limiar. O complemento abaixo foi preparado antes de executar novas amostras; não é resultado aprovado.

## Semântica conferida em fontes primárias

O Chromium emite o par de trace `EventTiming` quando `devtools.timeline` ou `latency` estão ativos. Esse caminho é separado do filtro de exposição ao observer. Com `latency`, também registra processamento, apresentação e possíveis motivos de fallback, agrupados por quadro. Portanto, um par início/fim sozinho ainda não comprova apresentação: o fim pode ser um fallback. [Implementação WindowPerformance](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/core/timing/window_performance.cc).

O registro detalhado contém tipo, instante do evento, duração exata, identificação da interação, nó e frame. Seu fim usa a apresentação quando disponível, mas prioriza um fallback estabelecido. [PerformanceEventTiming](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/core/timing/performance_event_timing.cc).

O próprio DevTools pareia início/fim pelo ID e converte os tempos de processamento para o relógio do trace. Esse método permite separar fila, processamento e intervalo até o fim; não autoriza ignorar o motivo de fallback. [UserInteractionsHandler](https://raw.githubusercontent.com/ChromeDevTools/devtools-frontend/main/front_end/models/trace/handlers/UserInteractionsHandler.ts).

A tabela `chrome_event_latencies` do Perfetto informa se a entrada foi apresentada. Seus IDs de ligação direta a frames têm restrições para tipos que não são scroll. Não assumimos que esses campos existam para um click. [Referência Perfetto](https://perfetto.dev/docs/analysis/stdlib-docs#chrome-event_latency).

## Método preparado

1. Usar o mesmo artefato, fixture, viewport, latências e gesto de abertura. Fazer uma preparação excluída e cinco páginas independentes para cada latência, sem escolher apenas tentativas que emitiram uma entrada.
2. Capturar somente a janela do gesto após a tarefa pronta, com categorias `devtools.timeline`, `blink.user_timing`, `latency`, `input`, `latencyInfo`, `cc`, `viz` e frames. Não ligar profiler de CPU nem forçar GC.
3. Manter a instrumentação nativa de pointerdown/pointerup/click restrita ao resumo Navegar. Correlacionar tipo e timestamp com o frame CDP exato; exigir uma única interactionId. Preservar os IDs de nó como confirmação adicional.
4. Parear os registros assíncronos de início/fim do trace. Guardar duração exata, fila, processamento, IDs e os registros candidatos de apresentação. Rejeitar pares ausentes ou ambíguos.
5. Antes de chamar uma duração de apresentação, validar no trace real a ligação do evento ao grupo/flow que contém `EventPresentation`, e ausência de fallback para o evento pertinente. Um primeiro `DrawFrame` posterior, sozinho, não estabelece causalidade. Não usar timestamps de dois relógios sem conversão.
6. Se o formato JSON não preservar a ligação suficiente, a próxima etapa é processar o trace Perfetto com IDs de track/flow. Até essa prova, o campo de apresentação fica não confirmado. Não se infere apresentação pela duração de processamento nem por um callback rAF.

Instrumentos preparados: `.tmp/bench-portal-navigate-trace.mjs` e `.tmp/portal-interaction-trace.mjs`. O primeiro mantém os guardas funcionais e a limpeza do runner original, mas percorre somente Navegar. O segundo captura o trace e faz uma primeira correlação; **deliberadamente retorna `presentationConfirmed:false` até revisar a ligação real**. Os primeiros arquivos são um smoke de validação do instrumento, não a matriz temporal final.

Essa amostra terá overhead de tracing e será relatada separadamente. Não substituirá os `null` originais nem será misturada aos percentis da rodada sem trace. A apresentação informada pelo compositor do navegador não é medição física do display ou INP de campo.

## Smoke do instrumento e esquema confirmado

`portal-navegar-trace-smoke/resultados.json` contém duas páginas e limpeza completa de navegador, servidor e diretório próprio. Foi executado em concorrência com trabalho da central; seus tempos não são evidência de aceitação temporal. O arquivo original permanece com o marcador cauteloso de apresentação não confirmada da primeira versão do leitor.

O processamento offline posterior, sem nova amostragem, está em `portal-navegar-trace-smoke/join-verification.json`: seis eventos específicos confirmados nas duas páginas. O export JSON preserva `EventProcessing.args.event_timing` com frame, nó, interaction_id e tipo. O leitor exige esses quatro valores exatos e o instante de processamento coerente em até 2 microssegundos com o relógio EventTiming. Exige ainda um único slice `EventsInAnimationFrame` que contenha o processamento, no mesmo pid/tid/id2; nesse track, um único `EventPresentation` e um `EventEndTime` devem coincidir com o fim do evento em até 1 microssegundo. A duração reportada e a duração pareada devem coincidir em até 2 microssegundos. Os três eventos pointerdown/pointerup/click precisam estar presentes exatamente uma vez, sem fallback de evento ou grupo.

Dezesseis variantes inválidas foram recusadas: remover a apresentação, mudar seu track, registrar fallback, duplicar o processamento exato, mudar o frame do documento, alterar o endpoint, remover a duração e registrar fila negativa, cada uma nos dois traces. O método também exige tempos finitos e monotônicos, duração não negativa e processamento dentro do intervalo do evento. Nenhuma ligação usa o primeiro `DrawFrame`. Os IDs numéricos uint64 de latencyInfo não são usados, porque sua conversão por JSON pode perder precisão; o join usa os IDs de track preservados como strings e a identidade explícita do evento.

O método final antes da rodada formal tem SHA256 `3a4505688ddbf357bd08f92097d8768a5575d80ba59b33536a6999d2665456b8`; o runner tem SHA256 `486373507037302065ff133232f2248ae2d51acb346e8e9a06219a172af71492`. A rodada formal permanecerá separada, com cinco medidas e uma preparação por latência. Se a ligação falhar em qualquer entrada, o campo continuará não confirmado e a cobertura completa não será aprovada.

Os dois traces brutos do smoke ocupam 783.777 e 966.009 bytes e ficam preservados onde foram produzidos. Antes da rodada formal foi fixado o destino local `.tmp/portal-v4-navigate-traces-final` para todos os traces brutos, sem apagá-los. O relatório rastreado guarda caminho, hash, tamanho e provas compactas dos eventos, sem copiar os demais registros internos do navegador. O supervisor tem deadline de cinco minutos, encerra somente sua árvore criada se necessário e reprova timeout, artefato alterado, ausência de prova ou limpeza incompleta. O prazo é técnico e não aumenta nenhum orçamento de interação.
