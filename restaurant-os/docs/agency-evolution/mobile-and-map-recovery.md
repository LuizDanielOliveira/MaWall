# Retomada mobile e medição de mapas

As propostas 45/48 têm implementação local para Windows, Mac Intel e iOS.
O dono pediu otimização por sistema sem depender de modelos. Não há pedido
pendente de informação de hardware. Os mesmos contratos atendem navegadores
compatíveis em Apple Silicon e Android; isso não é homologação física.

## Retomada de localização

O compartilhador abandona a **leitura GPS** da geração anterior quando a página
para. Um navegador que suspende ou descarta esse callback não bloqueia a nova
leitura ao retomar. Cada leitura detém seu próprio lock: uma resposta antiga
não libera uma leitura nova nem envia coordenada de um consentimento anterior.

Uma requisição HTTP já iniciada continua protegida pelo lock até terminar; a
retomada não dispara outra por cima. A frequência continua em 30 segundos e a
precisão elevada continua condicionada à escolha de rastreamento. Erros
síncronos de adaptador liberam o lock. Uma negação síncrona de permissão não
deixa um timer ocioso consumindo recursos. A interface mantém posição enviada,
falha, consentimento desligado e confirmação de entrega como estados distintos.

Os testes exercitam suspensão sem callback, callback atrasado após reinício,
negação, HTTP atrasado, consentimento, reconciliação e conclusão sem repetição.
O recibo local está em `artifacts/agency-evolution/mobile-position-tests.log`.
Nenhum rastreamento em segundo plano, GPS simulado em produção ou nova fila de
cobrança foi acrescentado.

## Medição opt-in do mapa completo

Os dois componentes reais, Mapbox e Leaflet, registram o probe somente quando
o diagnóstico existente está habilitado. Fora disso não há objeto global,
observer, timer ou laço de medição. Mesmo com diagnóstico habilitado, é preciso
iniciar explicitamente uma janela de 1 a 60 segundos. Ocultar/desmontar a página
encerra a janela e remove listeners, observers e callbacks agendados.

Em uma sessão local/de teste, habilite `mawall.mapDiag=on` no localStorage e
recarregue a tela de entregas. Escolha o motor que já está montado:

```js
const probe = window.__mawallMapField.probes.leaflet; // ou .mapbox
probe.start({ durationMs: 10000, seed: 123, scenario: "dense", concurrentSuites: false });
// Execute seleção, arraste e zoom no mesmo cenário/seed de cada rodada.
// Após o prazo, ou para encerrar antes:
const receipt = probe.stop();
// O console pode copiar JSON.stringify(receipt), por escolha do operador.
```

O parâmetro seed **identifica** a fixture carregada pelo harness; não muda os
dados da aplicação. Repita a carga de `delivery-fixtures.mjs`, a versão do
bundle e a sequência de gestos para comparar execuções. Registre o hash do
bundle e sistema junto ao recibo de distribuição. Desative o diagnóstico ao
terminar. O probe não lê conta, endereço, nome, coordenada, token ou URL de tile
para exportação e não envia telemetria.

O recibo contém p50/p95 do proxy entrada→dois callbacks rAF, intervalos rAF
durante movimento, tarefas longas do documento quando suportadas, transições
de qualidade, heap JavaScript quando disponível, perda de contexto e duração
agregada de recursos de provedores de mapa conhecidos. Arrays e eventos são
limitados e o descarte fica explícito. A ausência de amostras resulta em null.

Esses sinais **não são INP, FPS da GPU ou memória da GPU**. Long tasks/heap são
do documento inteiro; duração de recurso não comprova cache/tile correto.
O probe não inventa medições indisponíveis no Safari. A lista textual, os
controles e o mecanismo existente de recuperação de câmera continuam sendo a
saída quando tiles ou contexto falham. Os testes de ciclo de vida dos motores
continuam separados dos benchmarks de geometria.

## Matriz de execução e limites

No Windows/Mac Intel: mesma seed e carga em ambos os motores; seleção, arraste,
zoom, perda de tile/contexto e vinte ciclos de entrada/saída. No iOS: suspender
o app, bloquear a tela, negar/revogar localização, ficar offline e retomar;
conferir a tentativa existente quando a resposta de conclusão se perde. A
reinstalação da PWA deve recuperar estado autorizado do servidor, sem supor que
armazenamento local ou consentimento sobreviveram.

As regressões automáticas usam adaptadores sintéticos. Bateria, pressão de
memória, WindowServer, GPU Intel, Safari físico e reinstalação PWA real não
foram medidos aqui. Não há limite universal inventado para esses aparelhos;
o baseline deve ser comparado no mesmo ambiente e com concorrência de outras
suites registrada. Nenhuma prova local promove automaticamente distribuição.
