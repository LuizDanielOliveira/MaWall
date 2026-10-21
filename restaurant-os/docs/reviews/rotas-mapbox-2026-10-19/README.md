# Mapa de Rotas (Mapbox): clique num cartão e enquadramento (19/10/2026)

Continuação de `../rotas-mapbox-2026-10-18/`. Mesmo banco
(`scripts/bench-delivery-mapbox-load.mjs`), mesmo build de produção, mesmo
Chromium headless com WebGL por software, perfil `operacao` (60 paradas, 15
entregadores), `--api-latency=600`. Os nomes históricos `desktop` e `celular`
continuam nos JSONs e na CLI. Ambos usam viewport de **1440×900, DPR 1,
`mobile: false`, e cliques de mouse**. Nas tabelas abaixo, **CPU 1×** corresponde
a `desktop`; **CPU 4×** corresponde a `celular`, que limita a CPU, aplica rede
de 150 ms/1,6 Mbps e anuncia 4 GB/4 núcleos. O segundo perfil mede uma página
desktop sob recursos limitados; não exercita layout estreito, eventos de toque,
orientação ou aparelho físico.

O estilo servido pelo banco contém apenas um fundo, sem tiles reais. O marco
“primeiro pino” observa um marcador no DOM, não a conclusão do desenho das ruas.
O cache de rede fica desabilitado nas duas visitas: “revisita” significa apenas
a preferência `rd-map-engine-mapbox` já gravada no `localStorage`, não recursos
do SDK em cache. Os números históricos foram preservados.

**Mudou o método.** O contêiner oscilou muito nesta sessão (a mesma build
variou mais de 1 s na doca entre uma bateria e outra). Para não comparar um
momento lento com um rápido, cada número abaixo é a mediana de **5 pares
intercalados**: um processo do banco por build, 1 aquecimento + 1 execução,
alternando a ordem (antes→depois, depois→antes, ...). JSON: `bench-primeira.json`
e `bench-revisita.json` (resumo e todas as execuções).

## O que mudou no código

1. **Clique com seleção ativa: 1 render da Central, não 3.** O `pointerdown` da doca
   virava estado (`pointerActive`) e o `pointerup` o desfazia: dois renders da
   Central inteira (7.000 linhas, doca, abas, fichas) antes do clique, mesmo
   quando a ordem já estava congelada pela seleção. Agora o dedo fica num ref
   e só vira estado quando é ele que segura a ordem (toque sem seleção, ou a
   seleção sair com o dedo apertado). Teste novo em
   `delivery-run-dock.behavior.test.mjs`.
2. **Enquadramento reaproveita o tamanho observado.** `fitPadding` lia `clientWidth` do host
   logo depois de o reconcile pendurar os marcadores, obrigando o navegador a
   refazer o layout da página inteira no meio do script (86 ms de CPU no
   perfil CPU 4×). O tamanho agora vem do `ResizeObserver` que já observava o
   host, com leitura direta antes da primeira observação e na medição do pino
   selecionado. Na revisão de 20/10, o evento `resize` do SDK também passou a
   atualizar esse cache antes dos marcadores: o canvas pode mudar antes da
   entrega do observador. O teste de ciclo de vida cobre essa ordem de eventos;
   essa correção de enquadramento não tem ganho de CPU medido.
3. **Números de casa sem `getStyle()` repetido.** `applyAddressNumberLabels`
   serializava o estilo inteiro a cada troca de tema, tipo de mapa ou modo
   leve. Quando nossa camada já existe, só repinta. Estilos com numeração
   nativa continuam sendo inspecionados para evitar camadas duplicadas.
4. **`preconnect` CORS para `api.mapbox.com`** junto do preload do SDK. O SDK
   vem por `<script>` (pool com credenciais) e o estilo/tiles por `fetch` CORS
   (outro pool). O banco desvia o Mapbox para um servidor local e não mede
   abertura de conexão: este item não aparece nos números.
5. **Banco:** `--cpu-profile=<pasta>` grava um `.cpuprofile` por execução, e o
   marco `loaderChunk` mostra quando o carregador do SDK chega.

Nenhuma função, animação, camada ou controle saiu.

## Primeira visita

| Medida | CPU 4× antes | CPU 4× depois | CPU 1× antes | CPU 1× depois |
|---|---:|---:|---:|---:|
| Commits do React em 5 seleções | 31 | **21** | 30 | **22** |
| Script nas 5 seleções (ms) | 1.891 | **1.402** (−26%) | 316 | **278** (−12%) |
| Tarefas longas até o 1º pino (ms) | 6.215 | 5.105 | 2.567 | 2.001 |
| Primeiro pino (ms) | 10.441 | 9.929 | 4.326 | 4.041 |
| Doca com cartões (ms) | 4.464 | 4.333 | 1.637 | 1.869 |

## Revisita

| Medida | CPU 4× antes | CPU 4× depois | CPU 1× antes | CPU 1× depois |
|---|---:|---:|---:|---:|
| Commits do React em 5 seleções | 29 | **21** | 30 | **23** |
| Script nas 5 seleções (ms) | 1.782 | **1.344** (−25%) | 334 | **256** (−23%) |
| Primeiro pino (ms) | 8.467 | 8.763 | 3.948 | 3.628 |

## Leitura

- **O ganho observado é a seleção por clique.** Os commits por 5 seleções caem
  de ~30 para ~22 nas medianas de todas as condições. O código evita 2 renders
  por clique quando a seleção já congela a ordem; o primeiro clique ainda
  precisa congelá-la. O script das seleções cai 25% no perfil CPU 4× na
  primeira visita e na revisita.
- **O carregamento ficou dentro do ruído.** O primeiro pino melhorou em três
  das quatro colunas e piorou 300 ms na revisita CPU 4×; a doca, que estas
  mudanças não tocam, variou ±230 ms entre as builds. Não dá para atribuir o
  carregamento a este PR com este contêiner.
- O que ainda domina o caminho até o pino é o próprio SDK: o `new Map`
  (avaliação, `_setupPainter`, shaders) é uma tarefa de ~2 s no perfil CPU 4×
  com WebGL por software. Esse custo não mede uma GPU física, e esta rodada
  não demonstra redução dele.
- Orçamento: `/app/delivery` foi de 399,53 para 399,59 KiB (teto 400). Mover
  o preload do SDK para o chunk da tela (sem esperar o chunk do carregador)
  economizaria 180-280 ms no perfil CPU 4×, mas custava 0,73 KiB e estourava o teto;
  ficou de fora.

## Rodada 2: cor uma vez por passada e uma leitura de layout a menos

Perfil de CPU da rodada 1 (CPU 4×, com sourcemap) apontou dois
custos nossos que sobraram:

1. **`deliveryPalette()` a cada parada.** O reconcile dos marcadores, os pinos
   ricos e a coleção de pinos leves pediam a cor de cada entrega por
   `STATUS_META[status].color`, um getter que chama `deliveryPalette()`. Cada
   chamada monta a revisão do cache (atributos, classes, folhas de estilo) antes
   de achar a paleta: com 60 paradas, centenas de chamadas por passada. Agora
   cada passada lê a paleta uma vez, preservando o mecanismo de invalidação
   existente.
2. **Leitura de `clientWidth` na montagem.** O efeito de visibilidade lia o
   tamanho do host logo ao montar, e o `IntersectionObserver` entregava a mesma
   resposta na primeira observação: 159 ms de CPU no perfil CPU 4× com o
   layout forçado. Com observer, a primeira leitura agora é a dele; sem
   observer (navegador antigo), a leitura síncrona continua.

Mediana registrada de 5 pares intercalados, rodada 1 contra rodada 2
(`bench-rodada2.json`). Esse arquivo contém somente os resumos, sem as
execuções individuais; não permite recalcular a dispersão ou os pares:

| Medida | CPU 4× r1 | CPU 4× r2 | CPU 1× r1 | CPU 1× r2 |
|---|---:|---:|---:|---:|
| Script nas 5 seleções, 1ª visita (ms) | 1.217 | **1.058** (−13%) | 226 | 230 |
| Script nas 5 seleções, revisita (ms) | 1.071 | **1.010** (−6%) | 176 | 171 |
| Ocupado nas 5 seleções, revisita (ms) | 2.893 | **2.589** (−11%) | 414 | 374 |
| Primeiro pino, 1ª visita (ms) | 8.396 | 8.230 | 3.462 | 3.086 |
| Primeiro pino, revisita (ms) | 6.994 | 6.820 | 3.214 | 3.203 |
| Tarefas longas até o 1º pino, 1ª visita (ms) | 4.086 | 3.996 | 1.734 | 1.424 |

As medianas registradas voltam a favorecer a seleção no perfil CPU 4×; o carregamento melhorou nas oito
colunas, mas por menos que o ruído do contêiner. Os números absolutos desta
tabela são de outro momento do contêiner que os das tabelas acima (mais
rápido) e não se comparam com eles; dentro da tabela, sim. Orçamento de
`/app/delivery`: 399,57 KiB.

Os perfis desta rodada concentram o custo restante da seleção no SDK (desenho,
`coveringTiles`, `_updateDOM` dos marcadores) e nas traduções da linha da doca;
no carregamento, no `new Map` do SDK. Outras otimizações exigem nova comparação.
Essas medições não demonstram que todas as alternativas foram esgotadas.
