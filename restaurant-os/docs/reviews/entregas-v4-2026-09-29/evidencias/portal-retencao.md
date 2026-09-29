# Retenção do portal: animação corrigida e permanência de 60 minutos

O artefato corrigido completou **60 minutos reais**, com 61 checkpoints, 632 nós DOM em todos eles, um documento, zero erros e recursos de interface constantes. Os snapshots equivalentes dos minutos 15 e 58 não contêm `CSSAnimation` nem natives classificados como destacados (`detachedness=2`). O crescimento de subárvores observado no artefato anterior não reapareceu nesta rodada. Isso comprova a estabilidade deste cenário local; não afirma heap absolutamente constante ou ausência de qualquer vazamento em outros percursos.

## Artefatos e execução

| Dado | Antes | Depois |
| --- | --- | --- |
| Revisão do artefato | `45eb428e` | `8f533534` |
| Início UTC | 10:14:16.123 | 11:25:22.890 |
| Encerramento observado | Interrupção externa após minuto 51; sem resultado final | 12:25:28.795, retorno 0 |
| HTML SHA-256 | `6cfb4bb087622b160e0f4b330f1e416a9e6be4dcc8b8644bb8f827ae8110ca2a` | `6f7fc0bbea1f900e0d8445db58dd44dfa306e108991198103ffa3b26b54e871f` |
| CSS SHA-256 | `6e35949e76529fdd9cad9eea124e6e62c5b37356cd9b98cc838df5c31bef1b8d` | `ae5db19836d0026d29ebf0ec7f538c64f242f7d8fcde5c859ae184027e4ba551` |

O JavaScript compilado é **idêntico** nos dois artefatos: SHA-256 `ea3bed4a7d4db55b0f9e145ef1d33011faf36f62f4c1bafc87221bddd0ad16f7`. A fixture também é idêntica, `d007bd0fae778b3a69da5c8fabf380bde82cffd22515e3d9b2624bc28d69c6b2`. O diff de `apps/menu/src` entre as revisões contém somente a troca do seletor de animação abaixo. Metadados completos estão nos manifests de [antes](portal-soak-render-final-60/startup.json) e [depois](portal-soak-animation-60/startup.json). Cada execução serviu cópia imutável do dist; o anterior foi preservado em `.tmp/portal-v4-before-animation-dist`.

Ambiente: Chrome 154.0.8037.58, Windows 11, Node 22.23.2, API sintética da mesma origem. A permanência executa 20 ciclos iniciais entre Corridas/Ajustes/Agora, depois um ciclo por minuto, com 60 ms entre as abas. Cada checkpoint volta à mesma tarefa em `#agora`, faz GC e mede. Não há relógio acelerado. Testes de outros componentes coexistiram em parte da janela; esta execução mede retenção, não aprova latência de gestos concorrentes.

A fixture conserva a mesma revisão durante toda a hora. O resultado registra **uma leitura de snapshot** (`counts.reads=1`), zero comandos de código/conclusão e consultas contínuas a `/changes` sem mudança de revisão. Portanto, esta é uma prova de polling e ciclos de superfície com dados estáveis, não de 60 minutos de refetch ou mutações operacionais. A frase genérica `periodic snapshot refresh` em `resultados.json.limits` é incorreta para este roteiro; o arquivo histórico permanece intacto e a interpretação correta fica registrada aqui.

## Defeito observado e correção

Antes, `.crun-navigation-options` recebia `crun-reveal` mesmo dentro de `<details>` fechado. A regra agora é `.crun-navigation-choice[open] > .crun-navigation-options`, mantendo 180 ms quando aberto e respeitando movimento reduzido. O [quality do CSS compilado](menu-courier-animation-quality.json) passou: fechado sem animação, aberto com `crun-reveal`, encerramento e abertura reduzida sem animação.

O artefato antigo manteve 632 nós até o minuto 40; a partir do 41 acrescentou aproximadamente 465 por minuto, chegando a 5.734 no 51. A inspeção viu somente 462 nós conectados, uma raiz, nenhum iframe/dialog e nenhum script externo na página. O heap do minuto 42 revelou caminhos fortes de DOM destacado por `CSSAnimation → DocumentTimeline → HTMLDocument → Global handles`. Não foi um acumulador de nós encontrado no estado da aplicação.

O [controle curto de motion](retencao-portal/animation-diagnostic.json), com 20 ciclos, não reproduziu esse crescimento em nenhum braço. Portanto, ele prova o escopo da animação; a evidência de permanência vem da rodada longa. A combinação de retenção identificada, alteração isolada de CSS, JavaScript/fixture idênticos e nova rodada sem o degrau sustenta a correção neste cenário. Não se atribui um bug genérico ao Chromium nem se extrapola para todos os aparelhos.

## Snapshots equivalentes e crescimento remanescente

| Artefato / checkpoint | Heap V8 antes da captura | DOM nativo | Listeners | CSSAnimation | Natives destacados |
| --- | ---: | ---: | ---: | ---: | ---: |
| Antes, minuto 15 | 1.691.028 B | 636 | 39 | 3 | 0 |
| Antes, minuto 42 | 1.845.720 B | 1.562 | 47 | 6 | 40 |
| Depois, minuto 15 | 1.691.020 B | 636 | 39 | 0 | 0 |
| Depois, minuto 58 | 1.724.596 B | 636 | 39 | 0 | 0 |

As novas capturas verificaram revisão, fase pronta, `#agora` e uma raiz. Pausaram V8 por 433,31 ms às 11:40:23.895 e 371,71 ms às 12:23:24.423 UTC. Essas pausas são diagnósticas e ficam fora de latência. O contador nativo durante a captura inclui wrappers temporários e não é o mesmo que o número de nós do grafo V8.

Entre os novos snapshots, o heap V8 cresceu 33.576 B e o grafo passou de 64.366 para 64.648 nós. As contagens **e os tamanhos próprios** de strings, closures, arrays JS, objetos comuns, Maps, Sets, Promises e Scripts permaneceram iguais. Os deltas positivos registrados são principalmente 26 `InstructionStream`/`Code` e seus metadados: 30.548 B em categorias de código. Os natives aumentaram 91 nós/3.172 B: 89 entradas de metadados internos, uma entrada genérica e um `ElementIntersectionObserverData`. Não houve crescimento de elementos DOM ou reaparecimento do retentor `CSSAnimation`.

Esses números descrevem classes efetivamente observadas; não são uma atribuição integral de dominadores. A busca limitada de caminhos não encontrou raiz curta para os maiores blocos de código, portanto não se afirma quem é dono de cada byte nem se chama toda a diferença de “aquecimento”. O dado relevante é que as coleções de aplicação e strings não cresceram entre esses estados equivalentes, enquanto o incremento ficou nas categorias acima.

Os resumos sanitizados de [15 minutos](retencao-portal/animation-checkpoint-inicial-resumo.json) e [58 minutos](retencao-portal/animation-checkpoint-final-resumo.json) contêm deltas e limites da análise. Os hashes das heaps brutas são, respectivamente, `9bc8996539b6c3d15641be9b858bed66c4c83d86bbb41d0fa70a181a6d1d9f56` e `81a3b5b390e5ac6936eb997511280eacf33e31dd2943fb932ad8089474d6e00f`. Os arquivos brutos ficam somente em `.tmp/portal-heap-animation-final`; nenhum texto privado de execução foi exportado nos resumos.

## Resultado completo e limites

O [resultado de 60 minutos](portal-soak-animation-60/resultados.json) registra 3.600.468 ms no último checkpoint: heap de 1.559.248 para 1.725.196 B, sempre 632 nós, um documento, um formulário, 26 controles e zero erros. Houve 39 listeners em 60 checkpoints e 44 no minuto 10, retornando a 39 no seguinte; não há crescimento acumulado de listeners. Buffers instrumentais permaneceram limitados. No minuto 58 havia um canal ativo, pico um, após 3.427 consultas do canal.

O [supervisor](portal-soak-animation-60/supervisor-result.json) terminou normalmente com código 0; os PIDs registrados de Node, Chrome e helper já estavam ausentes na verificação posterior. O ensaio anterior interrompido continua incompleto e nunca foi reclassificado como 60 minutos aprovados.

Esta prova cobre a parcela **portal** de retenção. V4-PER11 do redesign e V4-PER08 de UX também exigem a Central; não são promovidos por este relatório isolado. Os limites de fonte permanecem registrados em [retencao-portal-fonte.md](testes/retencao-portal-fonte.md): páginas de histórico crescem por pedido explícito; IDs de detalhes abertos e nomes de fuso têm retenção distinta, não exercitada por uma fixture fixa. A rodada não certifica histórico ilimitado, aparelho físico, GPS real, Maps/Waze, Mapbox, sessões publicadas ou uma população de usuários.
