# Retenção do portal: revisão da fonte e limites da atribuição

Revisão da execução de `portal-soak-render-final-60`, artefato com a correção de renderização única `45eb428e`. A execução foi interrompida externamente após o minuto 51, sem conclusão de 60 minutos. Os snapshots reais dos minutos 15 e 42 identificaram retenção de DOM destacado; não há aprovação de estabilidade deste artefato.

## Recursos examinados

| Recurso | Retenção e liberação na fonte | Relação com o soak atual |
| --- | --- | --- |
| `app.ts`: view, `lastHtml`, conclusão, recibo e viagem | Cada campo guarda o valor atual; novos resultados substituem o anterior. `destroy` cancela requisições, limpa comandos/rascunhos/histórico, mapas auxiliares e DOM próprio. | Não há lista de snapshots anteriores nem de HTMLs renderizados. O builder fecha sobre um único texto por chamada, que não é guardado depois do patch. |
| `patch.ts`: `drawn` | `WeakMap<Node, string>`: a chave não mantém um nó removido vivo. O pool de filhos é local a cada patch. | Conteúdo de regiões presentes é mantido para comparação; nós retirados podem ser coletados quando nenhuma outra referência existe. Contagem estável de DOM sozinha não demonstra ausência de outros retentores. |
| Comandos e `focusTickets` | Entradas existem enquanto o comando está enviando/incerto/reconciliando. Resposta, recusa definitiva ou observação remove a entrada; `gone`/`destroy` limpa tudo. Código pendente permanece apenas para a retentativa exata. | O soak de permanência não acumula novas intenções; não simula uma sequência ilimitada de comandos sem resposta. |
| `sync.ts` | Uma instância guarda um controller, um timer e uma função de cancelamento; `stop` aborta/limpa, e a geração recusa respostas antigas. | Canal anunciado pelo servidor, observado com pico um. Cada volta substitui o controller, sem array de respostas. |
| `http-contract.ts` | `fetchJson` executa `scope.cleanup()` em `finally`; remove o listener de abort do chamador e limpa o timeout em sucesso ou falha. | Evita acumular um listener/timer por long-poll encerrado. Um request em voo pode explicar uma diferença transitória de listeners entre checkpoints, sem por isso provar a origem de todo o crescimento. |
| Relógios, GPS e lifecycle | Dois intervalos da aplicação; o sharer tem um intervalo e uma posição em voo quando autorizado. Callbacks verificam geração; desmontagem remove listeners e para sharer/canal. | GPS não é habilitado pela fixture de permanência. Não há array de coordenadas no cliente. |
| `expandedDetails` | `Set<string>` conserva chaves abertas. Fecha uma chave quando a reencontra fechada e limpa tudo no `destroy`; não poda automaticamente IDs que desapareceram da corrida. | Limitação real de retenção de strings ao abrir detalhes de muitas entregas distintas numa mesma montagem. A fixture do soak não introduz IDs novos, portanto isso não atribui sua curva crescente. |
| `model.ts`: `usableZones` | `Map<string, boolean>` global, sem teto explícito ou limpeza; memoiza cada nome de fuso examinado, incluindo inválidos. Os formatadores `Intl` são objetos temporários, não ficam nesse cache. | Fuso fixo da fixture mantém cardinalidade fixa. Uma sequência de fusos distintos pode expandir esse mapa; isso não está exercitado pelo soak. Alocação temporária de `Intl` não basta para atribuir retenção após GC. |
| `state.runs.items` | Páginas são concatenadas quando a pessoa pede mais; nova primeira página reinicia a lista, e `gone`/`destroy` limpa. Não existe teto fixo de páginas carregadas. | Crescimento legítimo por histórico solicitado deve ser contado separadamente. O soak de abas não pede páginas extras. A prova específica de 10 mil registros requisitou três páginas e manteve 150 linhas. |
| `__portalBench` no renderer | `timings`, `longTasks` e `lifecycle` são limitados aos últimos 64 registros. Observers/listeners são criados uma vez por documento; contadores e timestamps são escalares. | Incluído no heap medido: não é correto atribuir 100% do heap ao produto. O relatório marca `observersBounded`; filas transitórias dos observers ainda dependem do navegador. |
| Cliente CDP e relatório no Node | `evaluate` usa `returnByValue: true`, sem guardar handles remotos de DOM. `pending` é removido a cada resposta. `samples` acumula um registro por checkpoint no processo do runner. `networkTrace` poderia crescer por request quando Network está habilitado. | `open()` desta harness não habilita `Network.enable`, portanto esse trace não recebe os eventos de rede. Essas estruturas do Node ficam fora de `Runtime.getHeapUsage` do renderer. Não explicam diretamente sua curva. |

## Curva parcial observada

Na rodada final, os minutos 0 a 11 passaram de 1.559.416 para 1.696.380 bytes usados após GC, incremento de 136.964 bytes. Os 632 nós permaneceram constantes; houve 39 listeners na maioria dos checkpoints e 41 nos minutos 4 e 11. Erros permaneceram zero e os buffers instrumentais limitados. São dados parciais: não equivalem à conclusão de 60 minutos.

A rodada anterior, de outro artefato, tinha 1.531.552 bytes no minuto 0 e 1.783.888 no minuto 48, com 617 nós e 38 listeners nos checkpoints examinados. Seu aumento desacelerou depois dos primeiros minutos, mas continuou pequeno e positivo. Os dois artefatos não são amostras intercambiáveis: a comparação final precisa usar o mesmo build e o mesmo estado de UI/dados.

Não foi encontrado na fonte um acumulador que receba uma entrada a cada tick ou long-poll no cenário estável. As duas coleções sem teto explícito e a acumulação intencional de páginas devem continuar descritas como limites. Para atribuir a curva remanescente, os critérios PER11/PER08 exigem snapshots equivalentes e análise dos retentores; não basta explicar o resultado como aquecimento, GC ou caches do navegador sem evidência desses caminhos.

## Snapshots reais e interrupção

Os resumos sanitizados estão em [retencao-portal](../retencao-portal/). As heaps brutas permanecem somente em `.tmp/portal-heap-render-final`; não são publicadas porque contêm strings de execução. As coletas pausaram V8 por aproximadamente 377 ms no minuto 15 e 397 ms no minuto 42. Essas janelas são diagnósticas e não entram em latência. O checkpoint planejado para o minuto 58 **não ocorreu**: o processo e o navegador já haviam sido encerrados.

| Checkpoint | Heap V8 antes da captura | Nós DOM nativos | Listeners | CSSAnimation no snapshot | Natives com detachedness=2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Minuto 15 | 1.691.028 B | 636 | 39 | 3 | 0 |
| Minuto 42 | 1.845.720 B | 1.562 | 47 | 6 | 40 |

O snapshot do minuto 42 contém caminhos fortes de subárvores destacadas por `CSSAnimation → DocumentTimeline → HTMLDocument → Global handles`. A busca de caminhos é limitada em profundidade e número de nós; não é cálculo de dominadores ou atribuição de todo o tamanho retido. O número total de nós do grafo V8 passou de 64.583 para 70.920, mas não deve ser confundido com o contador DOM nativo: o grafo também representa código, objetos e estruturas internas do navegador. Arrays JS aumentaram apenas duas unidades e `Script` continuou em duas unidades.

O soak registrou 632 nós no minuto 40, 1.103 no 41 e incremento de aproximadamente 465 por minuto até 5.734 no minuto 51. Na inspeção das 11:05:22 UTC havia 462 nós **conectados**, uma raiz do portal, um documento, nenhum iframe/dialog e apenas o script de módulo da mesma origem. Não foi observado script de extensão/antivírus ou segundo contexto nessa página. `document.getAnimations()` mostrou anteriormente três `crun-reveal` em execução com tempo corrente zero, mas depois retornou vazio enquanto o contador nativo continuava maior. Essa API não basta para enumerar retentores de subárvores já destacadas.

Os helpers CDP retornaram somente strings por valor (`returnByValue: true`); não guardaram `objectId` ou grupo remoto de elementos. As leituras de DOM podem criar wrappers transitórios e a captura pausa o runtime. O degrau começou antes da captura adicional do minuto 42. Esses fatos delimitam a interferência observada, mas não provam ausência de qualquer efeito instrumental.

## Correção de escopo da animação e limite causal

Foi detectada uma regra que aplicava `crun-reveal` às opções de navegação mesmo dentro de `<details>` fechado. Em Chrome separado, uma cópia real da folha compilada confirmou a correção de seletor: fechado passa de `crun-reveal/180ms` para `none/0s`; aberto preserva `crun-reveal/180ms`; com movimento reduzido ambos ficam em `none/0s`. A primeira tentativa de override inline foi descartada porque a CSP bloqueou sua aplicação; somente o diagnóstico com CSS servido de outra porta está publicado.

O teste de 20 ciclos, com 60 ms entre cada aba e 20 ms entre abrir/fechar o seletor, terminou em 507→584 nós e 30 listeners em **todos** os casos. Portanto, ele valida o escopo de motion e não reproduz o crescimento do soak. O caminho pelo sistema de animações é evidência concreta de retenção; afirmar que o seletor corrigiu o crescimento de longo prazo exige nova permanência completa no artefato corrigido. O artefato anterior foi preservado em `.tmp/portal-v4-before-animation-dist`, com HTML SHA-256 `6cfb4bb087622b160e0f4b330f1e416a9e6be4dcc8b8644bb8f827ae8110ca2a`.

## Nova permanência: checkpoint inicial e fechamento

`portal-soak-animation-60` começou às 11:25:22.890 UTC, em processo separado e oculto, com artefato `8f533534` e CSS SHA-256 `ae5db19836d0026d29ebf0ec7f538c64f242f7d8fcde5c859ae184027e4ba551`. O supervisor independente confirmou o único alvo do portal, a revisão do documento, a fase pronta e uma raiz antes de agendar as coletas.

Às 11:40:23.895 UTC, a captura do minuto 15 pausou V8 por 433,31 ms: 1.691.020 bytes usados antes da captura, 636 nós nativos e 39 listeners. O grafo não contém `CSSAnimation` nem natives com `detachedness=2`; o artefato anterior tinha três `CSSAnimation` nessa etapa. O checkpoint normal do soak continuou em 632 nós/39 listeners. Os arquivos `animation-checkpoint-inicial*.json` documentam essa observação inicial.

A coleta de 58 minutos e a permanência de 60 minutos foram depois concluídas, com retorno 0 do supervisor. O segundo grafo manteve zero `CSSAnimation`/natives destacados e as mesmas contagens/tamanhos de arrays JS, Maps, Sets, strings e closures. A variação de heap ficou principalmente em código e metadados internos, explicitamente quantificados na [síntese final](../portal-retencao.md). Os 61 checkpoints normais mantiveram 632 nós, com um documento e zero erros. Esse resultado fecha a parcela do portal no cenário; a aprovação dos critérios compostos ainda depende da evidência da Central.

## Referências de implementação

- [app.ts](../../../../../apps/menu/src/courier/app.ts): `render`, `loadRuns`, `sendEnvelope`, `destroy`.
- [patch.ts](../../../../../apps/menu/src/courier/patch.ts): `drawn`, `patchChildren`.
- [state.ts](../../../../../apps/menu/src/courier/state.ts): respostas de comandos, `applyView`, `gone`.
- [sync.ts](../../../../../apps/menu/src/courier/sync.ts): `loop`, `sleep`, `stop`.
- [position.ts](../../../../../apps/menu/src/courier/position.ts): sharer e geração.
- [http-contract.ts](../../../../../apps/menu/src/http-contract.ts): `requestScope`, `fetchJson`.
- [model.ts](../../../../../apps/menu/src/courier/model.ts): `usableZones`, formatadores.
- [bench-courier-v4.mjs](../../../../../scripts/bench-courier-v4.mjs): instrumentação, `open`, `sample`.
- [bench-delivery-dock.mjs](../../../../../scripts/bench-delivery-dock.mjs): `evaluate`.
- [check-web-browser-quality.mjs](../../../../../scripts/check-web-browser-quality.mjs): `CdpClient`.
