# Experimento V10: manter subtree de tela oculta com opacity

Preparado em 2026-10-04 23:43-23:49 UTC. Somente proposta: patch nao aplicado, nenhuma medicao/teste/build/GPU executados. Candidato de desempenho no Perf3: `6cd5888b7ea41b6e5bf2a69159e4ea759c365997`, arvore `16ee5cef37bacf5521619acfbd1e958b6ddaaf42`; primary release imutavel beta.6: `9c172354daf768d84479cbafa47c3f0c9e22308f`. Este documento nao aprova aplicar, commitar, publicar ou fazer merge.

## Causa e limites da hipotese

Root informou Pedidos V9 com primeiro paint qualquer em cerca de 53 ms, conteudo em cerca de 310 ms e UpdateLayoutTree em cerca de 135 ms. Isso descreve um recibo existente, nao uma medicao nova minha, nem atribui todos esses 135 ms a content-visibility. Cache de seis telas e guardas ja existem. Opacity somente pode experimentar o custo de ocultar/revelar telas efetivamente retidas; nao remove a montagem fria, render React, dados, layout intrinseco ou criacao do canvas.

Hoje SectionSwap mantém molduras fora de Activity; ocultar desmonta efeitos e refs internos, conserva inert/aria-hidden e remove apenas display:none!important inserido pelo React quando content-visibility:hidden e suportado. A CSS oculta tem position:absolute, altura zero, content-visibility:hidden, nenhum fundo/entrada/pseudo ativo. **Nenhum desses contratos JS, API, identidade, auth, tenant, cache, pagamentos, providers, modal financeiro ou portal sera alterado pelo patch.**

Opacity 0 nao e herdado, mas ainda permite estilo e layout do subtree. Nao promete camada de compositor, GPU ou raster zero. Pointer-events:none e herdado: o proprio operations-shell-v2.css documenta uma invalidacao de 600-1450 descendentes no caminho pending e usa um pseudo para evitar esse custo. Reintroduzir a heranca nas telas ocultas pode desfazer esse beneficio.

## Patch opt-in e controle de geometria

Apenas um CSS recebe um bloco novo, sem alterar as regras existentes. O arquivo fonte congelado possui SHA-256 `38ee4a60133fec8e04d92b7eab764d409d47149da679d1dc2005786a8a5beb49`. Futura aplicacao SOMENTE no MaWall-perf3 e SOMENTE apos autorizacao do root; nunca aplicar no primary durante o gate.

O atributo de experimento no html deve ser colocado antes da primeira visita/cache e ficar fixo em cada execucao. Nenhum modo e padrao:

| Atributo data-ros-kept-visibility-experiment | Ocultacao | Objetivo |
|---|---|---|
| ausente | content-visibility:hidden original | baseline exato |
| geometry-control | content-visibility:hidden, novo parent/padding/clip | separar o custo da geometria do custo da ocultacao |
| opacity | opacity:0 e content-visibility:visible, mesmas mudancas de geometria | testar a hipotese sem heranca pointer-events; inert continua protegendo interacao |
| opacity-pointer | anterior mais pointer-events:none | variante solicitada, incluindo seu custo herdado |

As tres variantes estao dentro de @supports(content-visibility:hidden). Sem suporte, React conserva display:none!important; nenhuma variante tenta contornar essa guarda. As regras originais de pseudo oculto, pending, entrada finita, Activity, inert/aria e ownership continuam em vigor. Nao ha will-change, transform/offscreen, camada forcada, visibility herdada ou relaxamento do oraculo.

.app-content atualmente nao declara position:relative. Absolute simples pode ancorar mais acima, dar largura de viewport e gerar relayout ao revelar. O patch posiciona o parent e herda seu padding real: pretende que o conteudo interno oculto tenha a mesma largura e offset do frame ativo, incluindo regras mobile/role-focused. Isso **e uma hipotese de geometria que exige comparar bboxes reais**, nao prova de layout preservado. A moldura absoluta ainda tem block-size:0; com padding, sua caixa usada mede pelo menos dois paddings. Descendentes com altura percentual/posicionamento podem ter geometria diferente. Mudar para altura auto permitiria que telas longas invisiveis aumentassem scroll overflow; overflow:clip evita a proposta de deixar todo esse overflow sem limite. O novo containing block tambem pode alterar descendentes absolutos diretos de .app-content fora dos frames; verificar drawers/empty/loading/portal.

## Riscos funcionais e de custo a verificar

- A11y/foco: inert e aria-hidden devem continuar no mesmo commit. Provar zero Tab nas ocultas em 60 Tabs, zero foco programatico/ponteiro oculto, AX ignored, checkVisibility com opacityProperty/visibilityProperty e pixels sem vazamento; seletor existente sozinho nao e prova. Portais fora da moldura continuam dependendo do cleanup existente.
- Layout/rolagem: conferir bboxes internos ocultos/revelados, largura de linhas/canvas, scrollHeight e posicao antes/depois, inclusive tela longa, vazia, mobile e resize. A troca padding/width/clip pode continuar disparando layout amplo apesar da largura interna pretendida. Nao inferir ganho pelo menor paint inicial.
- Efeitos/canvas: Activity continua soltando efeitos/ref e owners de rAF/query/Mapbox. Mapbox destruido ao ocultar nao vira contexto retido por opacity. A perda antiga de camera ao remontar nao e regressao nova, mas o novo canvas/primeiro frame/DPR/resize/gestos/context cleanup precisam de prova.
- CPU/pintura/VRAM: opacity permite layout em seis subtrees. Animacoes CSS finitas dos descendentes podem continuar ocultas; Activity nao as interrompe. Nao adicionar animation:none global nem manter compositing forcado para mascarar custo. Reprovar se idle/heap/frames/rAF/contextos piorarem.
- Tema/paleta: os seis subtrees de opacity participam da recascade de tokens e das regras universais de freeze. Tema V8 strict0/8 informado pelo root continua reprovado. O atributo experimental nao altera tokens/classes: nao e necessario mudar a assinatura WeakMap geoPalette. Uma mudanca real de tema ainda invalida conforme o contrato; medir estilos/getComputedStyle/canvas e a animacao circular de 520 ms novamente.
- Entrada finita: ros-cascade usa 480 ms, atraso de 36 ms ate indice 7; primeiro filho usa transform sem opacity. Encontrada em Mesas/listas/Overview, nao ha ros-cascade literal em OrdersCenter. Orders CSS so anima linhas marcadas data-operational-change; nao atribuir o custo da primeira montagem de Pedidos a ros-cascade sem trace real. Preservar reduced-motion e marcadores de estado.
- Autorizacao: verificar cambio de tenant/sessao/permissoes/drop/eviction em todas as variantes. A preservacao estatica da fonte financeira nao substitui essas guardas. Cache6 nao autoriza passar dados entre identidades.

## A/B futuro e criterio de conclusao

Executar serialmente somente depois do gate/build atual e autorizacao de bancada. Fixar mesmo commit/base/build, viewport, DPR, CPU, massa, full/lite e motion; registrar modo e hashes. Comparar baseline ausente com geometry-control antes de atribuir diferenca a opacity. Depois opacity versus opacity-pointer isola heranca. Nao mudar budget, seletor, timeout, primeiro clique, fonte nem marcar conteudo pronto por paint qualquer. Primeiro acesso frio e revisita efetivamente guardada sao grupos separados; confirmar existingTarget/hiddenByKept antes do clique.

Preservar o harness oficial: conteudo com texto real e checkVisibility({opacityProperty:true,visibilityProperty:true}), rAF+MessageChannel e etiqueta visible-content-render-turn-proxy. Ele continua sendo proxy; primeira pintura arbitraria e skeleton nao satisfazem conteudo. Provar compositing/pixels nativos separadamente; nao mover o timestamp ou excluir animacao deliberada para obter PASS.

Todos os limites originais continuam:
- thread principal parada <=1%, quadros/s <=1, infinitas =0, rAF/s <=1;
- scroll fps p50 >=55 e long task max <=50 ms;
- click e troca INP <=100 ms; revisita pronta <=200 ms; primeiro acesso <=400 ms;
- Pedidos/Mesas via todos-os-modulos, turno com conteudo visivel p95 <=100 ms;
- cold TBT <=300 ms e crescimento heap em 5 minutos <=20%;
- todos os testes de guardas, telas, full/lite, reduced-motion e tema/pixels/residuos originais sem excepcao.

Futuros testes significativos: atributo ausente preserva CSS baseline; unsupported preserva display React; hidden/visible/pending rapid navigation nao vaza pseudo/foco; layout/conteudo/canvas com padding responsivo; cleanup de efeitos/portal e sessao/eviction; abas ocultas nao continuam clocks/paint; origem pending continua ativa correta. Nao foram escritos/executados novos testes agora porque o produto nao foi aplicado e a CPU pertence ao gate. Resultado aceitavel exige cada budget e cada guarda aprovados; nao declarar liso pelo agregado de medias. Mac real/Brave/Radeon continua prova propria.

