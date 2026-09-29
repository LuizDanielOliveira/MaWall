# Central de entregas — desempenho V4

## Encerramento por mudança explícita de escopo — 29/09/2026

O usuário decidiu **concluir segurança e deixar o desempenho como está**, com
um documento pronto para retomá-lo depois. Não há medições em execução nem
aprovação integral de desempenho. O [roteiro de retomada](retomar-desempenho.md)
preserva a ordem recomendada, comandos existentes, hipóteses não aplicadas e
limitações dos instrumentos. Depois, o usuário autorizou integrar o trabalho;
este relatório não afirma merge ou deploy antes da verificação da integração.

O último produto compilado e medido é **3935f6a969f3df0a00d224a4bc8095d83e8a6c24**,
pin `.tmp/central-v4-3935f6a9-dist`. Seu [manifesto](evidencias/perf-depois/central-v4-3935f6a9-dist/artifact.json)
registra índice SHA256 `f0a8ab2a89c6a65b29b7eb151ab791214e5950ed43a85654fbea5de488b67e5d`
e inventário `806d6a1e060e9f693acdc12140c43745c174495f01444eaf762b6c10111cf937`.
Gate web **3.772/3.772**, orçamento **399,71/400 KiB**, 111 respostas e scanner
aprovado. O excesso histórico de bundle foi corrigido; a primeira interação
fria continua pendente. Nenhum teto foi aumentado.

| Medição final preservada | Resultado | Conclusão delimitada |
|---|---|---|
| Estresse Windows GPU, 1 aquecimento + 5 medidas | Proxy de 40 teclas p95 88,305 ms, máximo 92,4 ms; main 742,38/775,4 ms | Ganho de resposta medido; proxy não prova pintura |
| Pan do mesmo estresse | LT máximas 110/98/192/55/107 ms | Sem atribuição suficiente para aprovar a ausência de tarefa própria ≥100 ms |
| Desktop GPU pico, diagnóstico 1+1 | DrawFrame p95 9,251 ms; limite conservador por quadro 4,848 ms | Cadência ~180 Hz; não aprova parcela própria ≤4 ms nem referência física de 60 Hz |
| Linux software limitado, controle 1+1 | DrawFrame p95 28,43 ms com trace mínimo e 26,10 ms com completo | O desvio não pode ser explicado apenas pelo trace completo |
| Histórico frio, smoke com apresentação exata | DOM 222,3 ms; apresentação 241,655 ms; LT 133 ms | Reprovação observada; ainda não é p95 de cinco medidas por célula |
| Controle de sonda fria original/rAF limitado | LT 110/111 ms; DOM 184,4/195,5 ms | Custo da sonda caiu, mas o bloqueio persistiu; não houve desconto dos resultados |
| Comandos canônicos, smoke pareado | Quatro jornadas funcionais válidas; apresentação de feedback 1/6 antes e 2/6 depois | Os nulos são lacunas instrumentais; a matriz longa não foi executada |
| Digitação com apresentação exata | 8/8 teclas no smoke | Confirma valor do input, não toda a lista nem cinco rodadas |

No estresse final, rolagem e seleção não tiveram long tasks; digitação teve
duas de 52 e 56 ms. A prova canônica de comandos manteve os IDs, corpos,
hit-test e câmera/zoom no pointerdown. O helper de apresentação recusou tracks
sem encerramento de `EventsInAnimationFrame`, e o conteúdo animado pode ficar
visível após o primeiro paint do clique. As propostas de extensão do join
**não foram implementadas nem validadas**. Não se converte ausência de prova
em rapidez. Evidências completas em
`evidencias/perf-depois/windows-gpu-3935f6a9/` e no lado correspondente
`evidencias/perf-antes/windows-gpu-3935f6a9/`.

A abertura dos destinos textuais preservou todos os 988 botões leves no
estresse: DOM 39,4 ms, proxy 105,8 ms e uma LT de 64 ms. É um diagnóstico
único, sem prova de pintura. Os vinte ciclos independentes do disclosure
no mesmo pin mantiveram 1.093 listeners, um mapa e zero linhas quando fechado;
DOM 8.621→8.623 e heap +156.168 B após GC. Não é uma nova hora nem demonstra
ausência absoluta de retenção; as horas e ciclos anteriores mantêm seus hashes.

Permanecem não executadas no último pin as matrizes completas de comandos,
primeiras superfícies, localidade, qualidade e cinco perfis Linux; os jobs
preparados não são resultados. `pointerActive` no pai é uma hipótese de custo
amplo para investigação, **não uma correção aplicada ou causalmente provada**.
O recorte do MouseDown do Histórico preserva React, estilo e layout no mesmo
evento, em `presentation-smoke/history-attribution.json` e
`cold-probe-control/raf60/history-attribution.json`.

A [checagem final de processos](evidencias/testes/central-performance-deferred-cleanup.json)
encontrou zero processos próprios. A matriz fica em **123 passed, 7 pending,
3 failed e 11 blocked**. Falhas de performance, lacunas de medição e bloqueios
externos permanecem explícitos. O adiamento solicitado não representa aceite.

## Marcos históricos da execução

As seções seguintes preservam os artefatos e decisões de cada fase. Frases
sobre etapas futuras descrevem o plano daquele momento; a situação vigente
é o encerramento acima e o roteiro de retomada, não uma bateria em andamento.

### Checkpoint histórico 3d8f30f6

O candidato de produto está congelado em
`.tmp/central-v4-3d8f30f6-dist`, com manifesto em
`evidencias/perf-depois/central-v4-3d8f30f6-dist/artifact.json`.
Seu `index.html` tem SHA256
`fc8ee41874b6bc29d1b30c27c82ce1e7ba8fa77f0476eee2cc482540654d0319`;
o inventário de 482 arquivos tem SHA256
`d17ace5ff9a1060c189e02961e36a7d08ef8bc23e34552b6901201d83ded2449`.
O build contém as correções de retenção, foco, paginação, resumo financeiro
em texto ampliado e feedback acessível durante o primeiro download do
inspetor e do simulador. A fonte de produto é a mesma de `29120eac`; o commit
`3d8f30f6` corrigiu somente um contrato de catálogo. O artefato foi reconstruído
e recebe sua própria identidade, sem rebatizar o build anterior.

O gate final confirmou 3.771 testes web, sem skips. O orçamento do bundle
desse artefato é **399,79 / 400 KiB**, com 111 respostas; o scanner também
passou. A tentativa `371f6272` de 400,20 KiB e a primeira compactação de
400,18 KiB continuam nos logs históricos. O ganho veio da entrega sob demanda
das frases exclusivas de cadastro, junto ao modal que as usa, e de um
cabeçalho de carregamento compartilhado. Os nomes de veículo usados pelos
cartões permanecem no catálogo inicial. As 499 folhas da união dos dois
catálogos, em cada idioma, conservam os valores anteriores sem duplicação
(`evidencias/testes/courier-catalog-move.json`).

O smoke compilado frio do mesmo artefato passou **6/6** em 15:53 UTC:
inspetor, simulação e cadastro, em pt-BR e en-US. Cada página teve contexto
isolado, cache HTTP desativado e bypass de service worker. A requisição do
chunk foi efetivamente pausada; o status permaneceu localizado e fora de
uma região `aria-busy`; fechar antes da resposta impediu reabertura tardia,
e a abertura seguinte exibiu conteúdo traduzido. Não houve erro de execução
nem mutação. Evidências: `evidencias/perf-depois/cold-panels-3d8-isolated/cenario-paineis.json`
e `evidencias/testes/cold-panels-3d8-isolated.log`. As tentativas anteriores
com `pending=0` são falhas de isolamento do instrumento, sem prova de qual
mecanismo de cache as causou; não são resultados de latência do produto.

Os 60 minutos corrigidos pertencem ao artefato `1b0f1c53`; os ciclos de foco
e a aba oculta pertencem a `73bcc5fb`. As seções abaixo delimitam a composição
dessas provas por caminho de código. Nenhuma dessas execuções é renomeada
como uma hora do candidato `3d8f30f6`. A matriz de latência final está sendo
executada em janela exclusiva. Os resultados de 116 ms no artefato anterior
permanecem históricos; o candidato final também registrou tarefas de pan
que exigem atribuição, descritas abaixo.

Windows GPU e Linux software são ambientes distintos. O primeiro usa a RTX
3070 Ti, ANGLE/D3D11, Chrome 154.0.8037.58 e monitor observado em 179 Hz. O
segundo usa Chrome 154.0.8037.57 no Docker Desktop/WSL2, com limites reais de
4 CPUs e 4 GiB, sem rede externa. Esse container compartilha o host Windows;
as medições dos dois ambientes serão sequenciais. Não se compara um lado
Windows com outro Linux, nem se chama a cadência de 179 Hz de referência de
60 Hz.

### Primeiro controle final de estresse no Windows GPU

Em 15:53–16:00 UTC, cada conjunto abaixo teve um aquecimento descartado e
cinco medidas no artefato `3d8f30f6`. O JSON confirma RTX 3070 Ti/ANGLE D3D11,
um mapa, 25 cartões montados ao final e os 183 marcadores de veículos do
fixture, sem erros de execução. As amostras não são misturadas.

| Método | Teclas medidas | Proxy de digitação p95 / máximo | Máximas de LT no pan, por rodada |
|---|---:|---:|---|
| Observador LoAF limitado | 40 | 83,72 / 86,30 ms | 102 / 58 / 163 / 69 / 96 ms |
| Controle sem LoAF | 40 | 78,21 / 83,30 ms | 63 / 58 / 61 / 98 / 96 ms |

O controle sem LoAF não teve LT em digitação, seleção, rolagem ou repouso;
nenhuma tarefa do conjunto atingiu 100 ms. Na amostra com LoAF, a tarefa de
163 ms continua sem atribuição suficiente. Ausência de scripts no registro
de um frame não prova origem externa, e uma rodada posterior não atribui a
anterior. O observador também não permite somar callbacks de tarefas distintas
e chamar o resultado de uma única tarefa própria. A evidência é compatível
com influência do método ou variabilidade, mas não identifica a causa.

O proxy de digitação não comprova apresentação. As provas exatas de input e
primeiras superfícies são complementos separados. Seus resultados, o A/B e
a referência Linux ainda estão em execução. Arquivos:
`evidencias/perf-depois/windows-gpu-final/dock/dock-estresse.json` e
`evidencias/perf-depois/windows-gpu-final/controle-sem-loaf/dock-estresse.json`;
os supervisores adjacentes registram horários, comandos e término com exit 0.

### Comparação pareada da doca, já concluída

Os dois lados usaram Windows GPU, a mesma fixture e o mesmo observador LoAF
limitado, com um aquecimento e cinco medidas por perfil. O lado anterior é
o artefato imutável de `ccd7f6d1`; o posterior é `3d8f30f6`. Cada célula contém
40 teclas. Os relatórios permanecem em
`evidencias/perf-{antes,depois}/windows-gpu-final/dock/`.

| Perfil | Antes: proxy p95 / máximo | Depois: proxy p95 / máximo |
|---|---:|---:|
| Pico, 250 paradas | 61,82 / 71,00 ms | 36,32 / 36,70 ms |
| Estresse, 1.000 paradas | 742,38 / 775,40 ms | 83,72 / 86,30 ms |

No estresse, a redução do p95 do proxy é de 88,72%. As cinco rodadas
anteriores tiveram LT de digitação com máximas de 658 a 717 ms; depois,
somente uma registrou uma tarefa de 50 ms. Isso demonstra a redução do
trabalho percebido pela sonda, sem chamar o proxy de apresentação física.
Os pans anteriores tiveram máximas de 71 a 92 ms; o candidato teve as
máximas de 58 a 163 ms já discriminadas. A melhora na busca não aprova
automaticamente o orçamento do mapa.

### Atribuição nativa e limite da conclusão

Uma captura diagnóstica enriquecida, separada do aceite, executou um
aquecimento e três rodadas fixas. A terceira reproduziu uma LT de 166 ms.
No mesmo PID/TID e intervalo, o trace registra `RasterImplementation::Finish`
e `CommandBufferHelper::Finish`, com `CommandBufferProxyImpl::WaitForGetOffset`
ocupando 165,244 ms. Portanto essa pausa específica contém uma espera
síncrona do command buffer. Não identifica, por si só, a causa do bloqueio
da GPU nem permite atribuí-lo ao driver ou ao antivírus.

O recorte integral está em
`evidencias/perf-depois/windows-gpu-final/native-trace/run3-full-tail.json`:
1.239 eventos no pai e todos os 27 que sobrepõem a cauda, sem truncamento
top-N, com SHA256 do raw `5c4988aeb023b8e3bebeb0ef41f7e11b0461aee117e39f3f64ff4dfb606a36de`.
A calibração entre os relógios variou 53 µs; a união com LT admite 1 ms de
tolerância e não representa contenção matemática exata. Tempos de thread
inconsistentes em outro trace impedem usar a diferença wall/thread como
prova quantitativa de CPU ociosa. As tarefas antigas de 163 e 103 ms
continuam sem atribuição própria; uma nova captura não reescreve a anterior.

### Comandos: tentativa inválida preservada e preparo corrigido

A tentativa encerrada às 16:31:23 UTC não encontrou Despachar na primeira
página do candidato. O instrumento antigo aceitava ausência de alvo; por
isso o exit 0 não aprova essa matriz. Os JSONs e logs originais permanecem
em `windows-gpu-final/comandos` dos dois lados.

O novo preparo fixa os mesmos IDs canônicos e digita o mesmo código completo
na busca antes de medir. Confere que o mapa mantém todas as entidades,
exige hit-test no alvo correto, pointerdown nativo e os comandos exatos,
incluindo corpo, versão, chave e contagem. O smoke pareado terminou às
16:42:31 UTC: quatro jornadas e oito comandos, parado e em movimento,
sem falha nos guards. Os resultados ficam em
`perf-{antes,depois}/windows-gpu-final/comandos-canonicos-smoke`.
São provas funcionais de preparo, não amostras de aprovação temporal.

## Escopo e referência

Trabalho em `C:\Users\Luiz\Documents\GitHub\MaWall`, branch
`codex/portal-v4-20260929`, a partir de `ccd7f6d1` (PR #396). A `main` já
trazia geometria por referência, feedback local de comando, contadores/busca
de mil paradas e investigação de memória de 60 minutos. Esses contratos são
preservados; as aprovações V3 não aprovam automaticamente a V4.

As primeiras medições desta pasta usam Windows 11 `10.0.26200`, Ryzen 7 5700G (16
processadores lógicos), 15,4 GiB de RAM, Node **22.23.2**, Chrome
**154.0.8037.58**, viewport **1440×900**, DPR padrão do harness, headless e
`--disable-gpu`. Leaflet real e respostas de API sintéticas. O navegador
Windows também carregou tiles reais, conforme a correção de método abaixo.
Não são provas de GPU, Mapbox, parceiro, aparelho físico ou API/banco reais.

A comparação controlada adicional preparada, ainda pendente de execução
formal no artefato paginado, usa Linux/WSL2 em `mawall-browser-v4:20260929`,
Node 22.23.2 e Chrome 154.0.8037.57. O Docker impõe **4 CPUs / 4 GiB**,
com afinidade 0–3, `/dev/shm` de 1 GiB e renderização por software. A rede
externa é desligada por `--network=none`; preview e CDP usam loopback.
`os.cpus()` e `totalmem()`
ainda descrevem o host Linux (16 CPUs / 7,45 GiB); `limits.json` registra os
limites efetivos de cgroup, sem rebatizar o host como máquina de 4 CPUs.
O contêiner não recebe o injetor do antivírus do Windows. Os dois ambientes
são resultados distintos; não se compara diretamente Windows antes com
Linux depois.

O build de referência foi produzido em `2026-09-29T09:07:31.572Z`, com
Leaflet e CSS originais de `ccd7f6d1`. O leitor de snapshot já estava sendo
isolado por sessão durante o build: o artefato **não é um build limpo daquele
SHA**. Os relatórios registram `gitDirty: true`; o SHA identifica a base.
`index.html` da referência: SHA256
`263a9256eef90358c01915b7d437bb052d07f8d34128c3632c8504dd21f97ee5`.

Para a comparação Linux, uma segunda referência foi construída em worktree
limpo de `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4` e congelada em
`.tmp/central-v4-before-dist`. Seu `index.html` tem SHA256
`f2f9b14add1ee6154e18bfeab24c7bf31c311f7ba5169f952c3170f1552d934b`;
o log é `evidencias/perf-antes/build-clean-main.log`. A comparação usa o
mesmo runner atual nos dois lados, inclusive o clique corrigido abaixo.

Os agentes suspenderam testes/builds/capturas concorrentes durante as baterias
curtas. Processos normais do Windows não foram removidos nem desativados.
Temperatura/energia não foram medidos. O relógio de negócio
continua correndo; seed/composição e roteiro são mantidos entre as baterias.

## Mudanças de implementação

- Um Canvas compartilhado desenha as linhas quando o mapa passa de 24
  corridas. Todos os caminhos, traços, cores, destinos, marcadores, retornos e
  controles continuam presentes. O tracejado de volume fica estático; motos,
  progresso e tempo continuam no laço existente. SVG permanece em prévias,
  ensaios e conjuntos pequenos. Não há biblioteca ou worker novo.
- O renderer permanece vivo até o mapa sair. Crescer de um conjunto pequeno
  migra apenas Paths, libera elementos SVG antigos e preserva motos e seus
  registros de progresso. Diminuir o volume não alterna renderers. Linhas de
  progresso sem ação própria deixam de pagar hit-test de ponteiro.
- O leitor de geometria pertence à montagem/credencial. Desmontagem ou troca
  de credencial limpa o cache; uma resposta antiga não o repovoa. Leituras
  concorrentes conservam as referências que já possuíam e a mais antiga não
  expulsa as pernas de uma leitura mais nova já concluída. Abort não dispara
  uma leitura integral extra. Compatibilidade com API anterior permanece.
- A lista monta páginas de **25 resultados**; contadores, ordenação e busca
  operam sobre o instantâneo completo. Setas atravessam páginas, Home/End
  chegam às pontas do conjunto e a seleção do mapa revela a página correta.
  Remover itens anteriores não desloca uma janela ancorada nem torna os
  últimos resultados inacessíveis.
- Durante a digitação, o pool retém somente os 25 cartões da página-base,
  com `hidden` nos não resultados. Até 25 resultados externos podem se
  juntar a eles: **máximo de 50 cartões no DOM e 25 visíveis**, sem acumular
  consultas anteriores. Navegação explícita/aba/ordenação/entregador limpa
  a base; remoção ou mudança de versão/resumo a poda. O pool evita commits
  de desmontagem a cada caractere e a paginação impede a retenção de 128
  formulários que a primeira tentativa mantinha.
- Rascunhos vivem em memória por montagem da lista e por id/versão/resumo.
  Desmontar uma página preserva campos ainda válidos; dados removidos ou
  novas versões invalidam campos e callbacks. O envio tem guarda síncrona
  que sobrevive à mudança de página. Nenhum rascunho vai para storage.
  O pai remonta por tenant, filial, sessionVersion e authorizationIdentity;
  uma renovação normal de autorização não apaga o formulário.
- O foco atravessa vizinhos ocultos; busca mantém seu foco em refetch. Um
  reveal que aguarda chunk lazy é revogável por gesto novo, remoção do alvo
  ou desmontagem e desconecta seu MutationObserver.
- Cartões de corrida paginados dispensam content-visibility:auto, que
  destrancava layout no keydown instrumentado. A caixa fixa do Leaflet
  contém seu layout/pintura. O cursor dos desenhos das motos deixa de herdar
  cada troca grab/grabbing; etiquetas fora da caixa de 72 px conservam área
  clicável e os mesmos cursores somente em marcadores já interativos.
- Textos exclusivos de RunCard/RunLine/RunInspector foram movidos para a
  parte deliveryRun já aguardada por esses chunks. Erro/toast de coleta e
  histórico continuam disponíveis antes de qualquer carregamento extra.
- `afterPaint` fecha as duas portas do MessageChannel depois do despacho da
  tarefa. O instrumento também fecha as portas depois de registrar o tempo.
  Isso é limpeza explícita de recursos, não uma afirmação de vazamento
  comprovado por heap.

Estas são descrições do código; o aceite depende das verificações abaixo.

## Roteiro reproduzível

Os limites usados no aceite são os dos dois documentos: feedback visual
inicial p95 ≤100 ms, interação crítica p95 ≤200 ms, trabalho próprio por
frame p95 ≤4 ms, nenhuma tarefa própria ≥100 ms após aquecimento e nenhuma
pausa de mapa/aplicação ≥250 ms. Todas as tarefas ≥50 ms devem ser
investigadas; sua mera existência **não** reprova o requisito. Em referência
de 60 Hz, o intervalo de frames deve ter p95 ≤20 ms com evidência além do
rAF. Uma média por frame ou um callback rAF rápido não responde a esses
critérios. A experiência de interação mantém custos do host, sem subtração
do antivírus; a atribuição do trabalho próprio é relatada separadamente.

Executar de `restaurant-os`, com o Node exigido no PATH e build hermético de
produção. Não reconstruir `apps/web/dist` durante a bateria.

```text
node scripts/bench-delivery-dock.mjs --profiles=pico,estresse --runs=5 --warmup=1 --seed=7 --out=<diretorio>/dock
node scripts/bench-delivery-scenarios.mjs --scenarios=comandos --latencies=0,800,3000 --runs=5 --seed=7 --out=<diretorio>/comandos
node scripts/bench-delivery-scenarios.mjs --scenarios=permanencia --soak-min=60 --heap-every=5 --seed=7 --out=<diretorio>/permanencia
```

As janelas de trace, quando usadas, são separadas: o profiler altera custo.
Antes do toque, o benchmark posiciona o controle e exige três frames com
retângulo estável e hit-test sobre o alvo. Só então envia pointerdown real
por CDP e inicia o tempo do gesto. Essa preparação evita tocar o cartão
vizinho quando `content-visibility` materializa o conteúdo após a rolagem;
o tempo informado não inclui o preparo da rolagem nem usa click sintético.
Feedback por MutationObserver indica mudança de DOM; o critério temporal usa
toque até pintura e Event Timing. Esses resultados de laboratório não são INP
de campo.

## Referência medida

Resultados completos em [`evidencias/perf-antes/dock/dock.md`](evidencias/perf-antes/dock/dock.md).
Uma rodada de aquecimento descartada e cinco medidas por perfil, seed 7.
Pico: 250 paradas / 73 corridas. Estresse: 1.000 paradas / 321 corridas,
200 entregadores e 271.939 vértices no snapshot.

| Medida | Pico: mediana / máximo | Estresse: mediana / máximo |
|---|---:|---:|
| Long tasks em todo o roteiro | 1 / 2 | 9 / 14 |
| Maior tarefa do roteiro (ms) | 66,5 / 79 | 877 / 1.020 |
| Maior tarefa na janela de digitação (ms) | 66,5 / 79 | 877 / 1.020 |
| Maior tarefa no pan/zoom (ms) | 52,5 / 53 | 120 / 203 |
| rAF p95 do roteiro (ms) | 50 / 50,1 | 66,7 / 83,4 |
| Long tasks parado (10 s) | 0 / 0 | 0 / 0 |

O resultado anterior de Linux/CPU compartilhada não substitui esta
referência. A tarefa longa da janela de digitação precisa ser atribuída por
trace antes de ser chamada de custo da busca ou do mapa.

O cenário de comandos da referência executou 30 páginas (5 por combinação
de 0/800/3.000 ms e mapa parado/em movimento). Recolher concluiu 30/30;
Despachar concluiu 25/30. As cinco falhas em mapa parado dizem
`planejador sem rota para confirmar`: esses dados nulos não aprovam o
critério. O harness passou a registrar o alvo realmente tocado e o estado do
planejador na falha para distinguir posicionamento do clique de erro da app.

## Atribuição por trace e influência do ambiente

[`trace-attribution.json`](evidencias/perf-depois/trace-attribution.json)
registra nomes, funções, duração, hash e tamanho dos dois traces. Os brutos
grandes ficam em `.tmp/v4-stress-after-estresse-1.json` e
`.tmp/v4-filter-trace-estresse-1.json`; consultas de URLs do software
injetado foram retiradas do resumo. São janelas de diagnóstico, não aceites
de latência, pois o profiler altera o custo. A segunda também coincidiu com
validação concorrente.

Antes da correção da busca, a maior tarefa foi de 1.612 ms no evento
`input`, com 1.602 ms no handler React e `removeChild` entre os maiores
custos de CPU. Depois da retenção dos cartões, a tarefa dominante foi
`keydown`: 1.615 dos 1.666 ms estavam em `OnKeyDown`, função do script
injetado pelo **Kaspersky**, seguida por `IsElementDisplayed` e layouts.
O `keypress` da mesma tarefa ocupou 23 ms. Nenhuma configuração do antivírus
foi alterada. Esse ambiente ainda reprova a experiência completa de
digitação; atribuir o trabalho externo não autoriza excluí-lo das métricas.

Uma sonda com `--gpu=hardware` confirmou pelo **CDP SystemInfo**, além da
presença do adaptador: `ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Ti ...
Direct3D11 ... D3D11-32.0.16.1692)`, com `2d_canvas`, `gpu_compositing` e
`rasterization` habilitados. O JSON está em
[`gpu-probe/dock-pico.json`](evidencias/perf-depois/gpu-probe/dock-pico.json).
Foi uma execução concorrente de diagnóstico, não uma bateria de aceite.
Isso prova aceleração real do Leaflet nesse host; não prova Mapbox nem
aparelho físico de loja.

**Correção de uma premissa herdada do harness:** seus textos dizem
"sem rede/tiles indisponíveis", mas os mocks interceptam fetch da API e
não bloqueiam imagens do mapa. Uma leitura CDP durante a permanência pico
confirmou 24/24 imagens carregadas de `tile.openstreetmap.org`, um mapa e
dois canvases. A evidência é
[`live-renderer-check.json`](evidencias/perf-depois/permanencia-pico/live-renderer-check.json).
Portanto os resultados Windows incluem tiles reais e uma rede externa não
controlada. Na comparação Linux formal `--network=none` torna a ausência
de tiles uma condição efetiva e idêntica nos dois lados. O ensaio de
lifecycle Linux anterior foi feito com a rede padrão; ele não certifica
falha de tiles. Nenhuma configuração de segurança do host foi alterada.

A ausência de configuração Mapbox foi conferida apenas nos caminhos dotenv
esperados e nas variáveis públicas nomeadas (incluindo o fallback legado
documentado, somente por tipo). Não havia `pk.*` utilizável em arquivo,
processo, usuário ou máquina. Nenhum valor foi registrado e nenhuma busca
ampla por segredos foi feita:
[`mapbox-public-config-presence.json`](evidencias/perf-depois/mapbox-public-config-presence.json).

## Estado da validação

- **91/91 testes focados passaram**, incluindo cache concorrente/abort/troca
  de sessão, migração para Canvas, 20 desmontagens com redraw pendente,
  comandos locais, GPS, seleção, reconstrução, foco, busca/contagem das mil
  paradas e exclusão dos cartões filtrados da navegação. Registro completo:
  [`central-tests.tap`](evidencias/perf-depois/central-tests.tap).
- Depois do ajuste de foco no refetch, **3/3 testes montados passaram**,
  cobrindo remoção, ocultação com vizinhos filtrados e preservação do foco
  que já está fora do cartão. São regressões adicionais/replicadas, não
  94 testes distintos: [`central-foco-filtrado.tap`](evidencias/testes/central-foco-filtrado.tap).
- `tsc --noEmit` passou; build Vite de produção passou. O orçamento de
  `/app/delivery` passou em **398,77/400 KiB**, 110 respostas, sem aumentar
  teto. Logs em `evidencias/perf-depois/typecheck-web.log`, `build-web.log` e
  `bundle-web.log`.
- O build posterior foi copiado para `.tmp/central-v4-final-dist` antes da
  permanência, para que os builds do gate não substituam chunks em uso.
  `index.html`: SHA256
  `8d0bcd4235f182ecb99740cf3ae6e8d19044734cafec229f4c706bc1e8c183b3`.
  Os runners aceitam `--dist` e registram o caminho; o padrão continua o
  `apps/web/dist`. A metadata de SHA indica a base, com trabalho local.
- O build com o último ajuste de foco foi congelado em
  `.tmp/central-v4-focus-dist`; `index.html` SHA256
  `4750efcd2d3cd5d484227ae5b48f4ac16f56928ce5d613e10f6ace5c86fcd0c0`.
  Às **10:02:01 UTC** iniciou uma segunda permanência de 60 minutos,
  em **pico/Canvas**, paralela à de operação/SVG. Ambas preservam o
  respectivo build; a formatação posterior não mudou a semântica.
- Em Chromium/Linux real, **20/20 ciclos de inspetor e 20 trocas de abas**
  conservaram o estado canônico (aba, busca, ids ordenados, inspetor,
  número de mapas e overflow). Foco voltou 20/20; nenhum branco, erro
  ou troca indevida do gatilho. Heap aquecido 14,1 → 14,1 MiB.
  [`cenario-inspetor.json`](evidencias/perf-depois/linux-lifecycle/cenario-inspetor.json)
  também conserva o crescimento inicial de nós/listeners, sem chamá-lo
  automaticamente de vazamento nem de limpeza integral.
- A aba ficou **hidden por 300 segundos reais**; nenhuma consulta nesse
  intervalo, exatamente uma releitura de summary e uma de map-snapshot
  na volta. Um mapa e um laço antes/depois, sem geometria reconstruída;
  12/12 motos mantiveram os nós. A posição saltou para o relógio vigente
  em até 200 ms; nos 1,8 s seguintes o maior deslocamento foi 1 px,
  sem replay de cinco minutos. Evidência:
  [`cenario-aba-oculta.json`](evidencias/perf-depois/linux-lifecycle/cenario-aba-oculta.json).
  Esse teste coincidiu com gate/soaks; seus frames não aprovam latência.
- A permanência original de operação/SVG concluiu 60 minutos. A de
  pico/Canvas parou após o minuto 52 com CDP_EVALUATE_TIMEOUT e é
  **incompleta**, sem relatório final; não aprova 60 minutos. O novo ensaio
  de pool/paginação começou em 11:42:13 UTC e tem checkpoints persistidos.
  Nenhuma curva de frames em ensaio concorrente aprova latência.

Referências técnicas consultadas: [Leaflet 1.9.4 — renderers](https://leafletjs.com/reference.html#renderer)
e [web.dev — custo de animações](https://web.dev/articles/animations-guide).
O workflow da skill `web-perf` depende de Chrome DevTools MCP, indisponível
nesta sessão; foi usado o harness CDP já existente no repositório.
# Reprovação confirmada e segunda correção em andamento

Em 29/09, a bateria Windows/Chromium 154 com RTX 3070 Ti real concluiu cinco
rodadas do perfil de 1.000 paradas. O artefato `central-v4-focus-dist` ainda
mantinha 128 cartões e cerca de 10.789 nós. Todas as rodadas tiveram tarefas
longas durante os gestos: a maior na digitação variou de 988 a 1.336 ms; no
pan/zoom, de 71 a 133 ms. O repouso teve zero tarefas longas. O gate e os
builds estavam parados; os ensaios de permanência continuavam com atividade
por minuto, explicitamente separada. GPU disponível não resolveu o caminho
de busca. A classificação dos critérios de estresse é **failed**, até nova
execução equivalente aprovar. Evidência: `evidencias/perf-depois/gpu-estresse-final`.

Essa medição motivou a correção que limita o DOM por páginas, preservando busca/contadores
integrais, navegação até o último resultado, foco do mapa e rascunhos por
versão. Os ensaios de permanência anteriores certificam somente seus
artefatos; não serão apresentados como ensaio da nova paginação.


## Paginação e correção causal — artefato final local

O build congelado em `.tmp/central-v4-pool25-final-dist` contém fonte
`a7257414` com as alterações centrais posteriormente salvas em
`4a21185a`. O arquivo index.html tem SHA256
`ceec6683e704a66457dedf820bae09e38f84e9fc9ad25b4a97a18d27bbdc0f9e`;
`evidencias/perf-depois/permanencia-pool25-final/artifact.json` enumera
482 arquivos com hashes. O candidateSha embutido pelo helper hermético é a
base histórica ccd7f6d1, não a identidade da fonte final.

O bundle passou em **399,92/400 KiB** de transferência da rota (Brotli q9 +
300 B por resposta), entrada **163,25/165 KiB** gzip. Nenhum teto foi elevado.
As tentativas anteriores excederam 400,90, 400,29 e 400,04 KiB; os logs
preservam as reprovações. A divisão dos textos sob demanda eliminou o excesso.

| Windows / RTX3070Ti / estresse | Digitação: maior LT | Pan/zoom: maior LT | Rolagem/seleção/repouso |
| --- | ---: | ---: | --- |
| Retenção integral, 5 rodadas | 988–1.336 ms | 71–133 ms | repouso sem LT |
| Página25, sem pool, smoke1 | 127 ms | 100 ms | sem LT |
| Página25 + pool limitado + cursor, smoke1 | nenhuma | 98 ms (3 LT) | sem LT |

As duas últimas linhas são **smokes de uma rodada**, sem profiler e com
CPU reservada; não substituem cinco rodadas/p95. A última execução ocorreu
com DB/gates parados. O portal permanecia aberto em soak com atividade
minuto a minuto. O smoke com três tarefas de pan, máximo 98 ms, **não
reprova sozinho o teto de tarefa própria de 100 ms**. Ele ainda não aprova
a célula: faltam cinco rodadas com aquecimento, atribuição dos eventos
≥50 ms e demais percentis. A reprovação formal anterior não é apagada por
um smoke. Não se subtrai antivírus do tempo que o operador sente.

Traces separados, com DB/profiler concorrentes, serviram somente para
atribuição: tirar content-visibility reduziu o flush de estilo do injetor,
mas expôs commit React/removeChild; o pool trata ambos. Fixar user-select
no html em um controle temporário não eliminou os picos de 2.007/2.022 nós
reestilizados, portanto essa hipótese foi descartada sem mudar o produto.
Isolar cursor nos desenhos removeu esse pico de milhares na captura
seguinte; o contrato com Leaflet real mede 2.132 → 486 elementos herdando
cursor e verifica equivalência de alvos/cursores. Pan residual permanece
em investigação. Essas capturas temporárias não são artefatos de produção.

Validação focada atual: pool/busca1.000/âncora/reveal **3/3**, foco e poda do
pool **2/2**, drafts **4/4**, isolamento de sessão/autorização do pai **4/4**,
cursor **1/1**, TypeScript/build/budget verdes. Os grupos se sobrepõem a
rodadas anteriores; não se somam como cobertura independente. Logs em
`evidencias/testes` e `evidencias/perf-depois`.

A permanência nova usa pico/Canvas, GPU real, uma hora, censo por minuto e
heap a cada cinco. Supervisor e progresso são persistidos; uma interrupção
fica marcada como tal. Logs instrumentais de requests são drenados para
contagens por endpoint no processo Node; o domínio CDP Network é desligado
após abertura para não reter corpos de tiles no renderer. A rede do
navegador continua ativa. Soak do portal e validação API podem concorrer;
essa hora mede retenção/lifecycle, **não aprova latência/frame**.

## Controles de pan posteriores, sem mudança de produto

Os controles abaixo usam o mesmo artefato pool25, uma rodada cada, GPU real
e CSS/atributos alterados somente pela harness. Não certificam orçamento nem
entram como código entregue. A comparação formal continua pendente.

| Controle causal | Long tasks de pan | Maior tarefa de pan | Digitação |
| --- | ---: | ---: | ---: |
| Fade nativo do tile, sem transição CSS adicional de opacity | 7 | 115 ms | 120 ms |
| Backdrop constante em none, atributos busy preservados | 4 | 108 ms | 136 ms |
| Atributo busy congelado, restante preservado | 4 | 101 ms | 111 ms |
| Cursor constante em toda a subárvore do mapa | 5 | 86 ms | 76 ms |

Nenhum controle demonstrou eliminar a causa ou forneceu cinco rodadas para
fechar o aceite; não foi aplicada uma correção especulativa de opacidade,
blur ou propagação de busy. Tarefas de 50–99 ms exigem investigação, não
reprovação automática. O trace do produto ainda mostra
recálculos de estilo de 1.907/2.014 elementos, enquanto os callbacks Canvas
de redraw duram cerca de 2–3 ms naqueles picos. No teclado, a maior tarefa
inclui aproximadamente 59 ms no OnKeyDown injetado, 26 ms em estilo e 15 ms
em React. O trace tem overhead e serve para atribuição, não substitui a
bateria sem profiler. Resultados em `evidencias/perf-depois/gpu-pool25-*-probe`.

O gate amplo também encontrou uma regressão funcional independente:
`Reordenar` aplicava a ordem nova, mas a âncora antiga da página podia
recortar a corrida recém-chegada. O gesto agora libera a âncora e o pool,
volta à primeira página e aplica a ordem vigente. O teste herdado M05/M06
passou com a correção (`evidencias/testes/reordenar-pagina.tap`).

## Permanência concluída e artefato final separado

A Central concluiu 60 minutos em 29/09/2026, de 11:42:16 a 12:42:31 UTC,
com supervisor encerrado em 12:42:35 UTC, código zero. Foram 61 checkpoints,
181 leituras de snapshot, 12 renovações da fixture, um mapa e um loop vivos,
sem erro de execução. A fixture é de pico (250 entregas), com câmera
recentralizada antes dos 13 snapshots de heap. Os resumos e o relatório
integral estão em `evidencias/perf-depois/permanencia-pool25-final`.

Isso comprova a conclusão do ensaio, **ainda não aprova retenção**: de 5 a
60 minutos, o heap comparável passou de 50.264.321 a 51.539.515 bytes; a
regressão linear sem os objetos instrumentais identificados deu 28,4 KiB/min.
Os listeners alcançáveis foram 1.169 no minuto 5 e 1.171 do minuto 10 ao 60,
salvo o pico transitório de 1.243 no minuto 15, recuperado no 20. Nós DOM
destacados passaram de 1.024 a 1.033 entre os minutos 5 e 10 e permaneceram
em 1.033, com oscilações de uma unidade. A ausência de crescimento contínuo
do DOM não resolve o incremento em arrays/strings: a atribuição por caminho
de retenção nos heaps brutos está pendente. Nenhum percentil de latência
dessa hora concorrente foi usado como aceite.

O build web da etapa obrigatória 36 e os 3.763 contratos web da etapa 37
passaram em `85c33a0d4ffc05ff4b42b88062f59b834011d7dd`, já com a correção de
Reordenar. Para a bateria final, os 482 arquivos foram copiados para
`.tmp/central-v4-85c33a0d-dist` e comparados byte a byte antes/depois da
cópia. Manifesto completo: `evidencias/perf-depois/final-artifact/artifact.json`.
SHA-256 do index: `501004f354193928aebe7448b7c2047ca1c1432a0c81ec8cda97d0e6790db7b4`.
Esse artefato é separado do bundle usado na permanência: o callback
Reordenar mudou depois dela, sem alteração dos caminhos de mapa/animação
ou aquisição de recursos. A referência do ensaio anterior não foi renomeada.

O runner de comandos/qualidade agora permite um aquecimento excluído por
célula e guarda cinco execuções medidas à parte. Opções, exclusão e contagens
passaram em sete testes (quatro novos e três guards), registrados em
`evidencias/testes/central-warmup-accounting.tap`. Trata-se de alteração
instrumental posterior ao build aprovado, sem mudança do produto ou dos
cálculos dos percentis. As células executadas depois estão discriminadas abaixo.

## Cinco rodadas de estresse com GPU física, antes do reparo de retenção

Em 13:02–13:04 UTC, o artefato 85c33a0d executou um aquecimento descartado
e cinco rodadas medidas, sem DB, build, trace, capturas ou outro soak concorrente.
Chrome 154 no Windows confirmou ANGLE/D3D11 na RTX 3070 Ti. O host manteve
seu antivírus e configuração normais. Relatório completo:
`evidencias/perf-depois/gpu-85-final/dock-estresse.json`.

As 40 teclas medidas tiveram proxy de feedback rAF+MessageChannel p50
25,45 ms, p95 85,575 ms e máximo 87,2 ms. Esse fence é um proxy, não prova
de apresentação do frame nem INP de campo. As maiores long tasks de digitação
foram 50/50/50/52/nenhuma ms; seleção, scroll e idle não registraram long task.
As maiores tarefas de pan foram 116/56/65/90/73 ms, com contagens 3/3/4/4/4.
A tarefa de 116 ms ainda não foi atribuída e não recebe a classificação
retroativa de externa com base em outro trace. Nenhuma tarefa atingiu 250 ms.
Não houve erro de execução ou falha HTTP fora da allowlist do fixture.

Os intervalos rAF de gestos tiveram p95 27,8–33,23 ms e p50 aproximadamente
5,6 ms; o monitor deste host opera a 179 Hz. Isso não comprova a célula física
de 60 Hz nem o orçamento de trabalho próprio p95 ≤4 ms. Permanecem necessários
o ensaio de frames com atribuição e as demais células previstas. O grande
ganho sobre 988–1.336 ms de digitação na versão sem paginação é mensurável,
mas não autoriza aprovar os requisitos ainda não medidos.

## Retenção atribuída e correção com controle positivo

A análise completa dos heaps anteriores, sem limitar aos maiores grupos,
encontrou 500 PinRecords no minuto 5 e 2.189 no minuto 60 para as mesmas
250 entregas. No final, 205 entregas tinham nove cópias de seu modelo.
Os caminhos fortes chegam do mapa Leaflet às camadas, aos listeners de clique
e ao contexto lexical do reconcile, que ainda guarda arrays de modelos antigos.
Contagens sanitizadas e caminhos: `permanencia-pool25-final/retainers`.

Os três listeners de destino rico, destino leve e moto agora são construídos
por uma fábrica no escopo do módulo. O contexto guarda apenas a ref de seleção
e o id escalar. A ref continua resolvendo o callback mais recente.
O teste monta o componente e Leaflet reais em oito snapshots e observa
2.000 modelos somente por WeakRef. Com os listeners antigos restaurados em
processo isolado, cinco GCs deixam 250 modelos obsoletos vivos. Com a correção,
todos os modelos obsoletos são coletados e ficam os 250 atuais. Os 267 cliques
de camadas ainda existentes usam a seleção atualizada. Os seis testes focados
incluem esse controle positivo, Canvas, vinte ciclos de limpeza e GPS; todos
passaram, assim como o typecheck. Evidência: `evidencias/testes/leaflet-selection-retention.tap`.

O ensaio anterior permanece reprovado para retenção. A prova em Node não
substitui uma hora em Chromium; a repetição compilada foi concluída e está
registrada na seção "Hora corrigida concluída", com identidade própria.

A repetição corrigida começou às 13:24:07 UTC, com supervisor 56464 e runner
36608. O bundle é do commit `1b0f1c5380e1258e742b2ba1dcd53e02373a358a`,
copiado de forma imutável para `.tmp/central-v4-retention-dist`; seu index tem
SHA-256 `29f3426318772d1aa0fe74f92700be8898aef792125e257edf864ffdb95e1c68`.
O manifesto completo está em `evidencias/perf-depois/permanencia-retention-fixed/artifact.json`.
O orçamento passou em 399,97/400 KiB. A inspeção AST do JavaScript emitido
confirma que a fábrica permanece no escopo do módulo, com três chamadas;
a otimização do compilador não reintroduziu o contexto do reconcile.

No marco histórico do minuto 20, os heaps dos minutos 0, 5, 10 e 20 já
continham exatamente 250 PinRecords cada, um por entrega. Essa constatação
parcial foi depois complementada pela hora concluída abaixo. Gates funcionais
e a suíte API concorreram com essa permanência, e as capturas a cada cinco
minutos têm suas pausas registradas. Os números de frame/latência dessa hora
não são usados para aceitar os orçamentos temporais.

## Hora corrigida concluída e limites de atribuição

O ensaio do artefato `1b0f1c53` terminou às 14:24:26 UTC, com 60 minutos,
61 checkpoints, 12 renovações do snapshot, zero erros e uma instância/loop do
mapa. O supervisor terminou com exit 0; a verificação de processos confirmou
que os PIDs e os argumentos específicos do ensaio não permanecem ativos.
`permanencia-retention-fixed/cleanup.json` registra a leitura de confirmação.

Os minutos 0, 5, 10, 20, 30 e 60 mantêm exatamente 250 PinRecords para 250 IDs,
uma cópia por ID. O heap completo, incluindo nós nativos do navegador, passou
de 49.925.519 B no minuto 10 para 49.738.687 B no minuto 60, redução de
186.832 B. As quantidades de arrays, objetos e strings também não crescem
entre esses checkpoints equivalentes. Isso confirma a eliminação da cadeia
de modelos antigos causada pelos listeners do Leaflet neste ensaio.

A análise de caminhos fortes dos dois heaps encontrou 1.033 nós destacados
em ambos: 889 alcançados por uma ref JavaScript, 98 por cache nativo de layout
e 46 pelo callback de animação dos marcadores. O censo não implica 1.033
vazamentos nem ausência de defeito. A ref do gatilho do inspetor guardava uma
subárvore antiga da doca mesmo depois de fechar: é a retenção limitada já
identificada em outro ensaio, corrigida depois desta hora em `69594a78`.
Ela foi validada depois no artefato `73bcc5fb`, pelos ciclos equivalentes
descritos na próxima seção; a hora acima mantém a identidade original.

Os listeners do heap passam de 1.171 para 1.243, mas a diferença inteira de
72 está em alvos de imagem: 112 para 184, enquanto os demais permanecem em
1.059. Os caminhos incluem `_tiles` do Leaflet e os quatro listeners nativos
por tile. O censo executado antes da captura ainda via 1.171; os heaps foram
capturados depois, permitindo que tiles transitórios mudassem nesse intervalo.
A oscilação é registrada com sua origem, sem confundi-la com crescimento de
listeners da doca. Os caminhos sanitizados estão em
`permanencia-retention-fixed/retainers/ownership010.json` e `ownership060.json`.

Os dois testes montados de limpeza de foco passam em StrictMode, preservando
a restauração, a reabertura pelo mesmo botão antes do frame, a troca de dono
e a remoção do gatilho. A comprovação compilada dos 20 + 20 ciclos e da aba
oculta por 300 s está em `evidencias/perf-depois/lifecycle-focus-final`, descrita
abaixo. Os seis critérios de memória, lifecycle e retomada foram atualizados
com essa prova complementar e os limites explícitos de cada artefato.

## Validação compilada da limpeza de foco

O artefato `73bcc5fb`, com index SHA-256
`c0694b1d491c6afdb01b3fbb4fa77b509479759f2b83b4be87ca46b183d41234`,
foi copiado com comparação de todos os 482 arquivos. Seu manifesto está em
`evidencias/perf-depois/final-73bcc5fb/artifact.json`; o gate web passou com
3.767 testes. Esta identidade é distinta da hora do mapa em `1b0f1c53`.

Após aquecer vinte trocas de aba e uma abertura do inspetor, vinte ciclos
medidos de abrir/fechar preservaram foco e estado canônico em todos os casos.
Mais vinte e depois outros vinte ciclos de aba deixaram o mesmo censo de
704 listeners nos quatro checkpoints. Os dois heaps finais têm 705 objetos
EventListener e somente 12 nós destacados, seis divs e seis SVGs alcançados
pelo callback dos seis marcadores. As subárvores antigas da doca, antes
alcançadas pela ref de foco, deixaram de existir. Os contadores de DOM variam
por fase de GC/tiles, mas a atribuição não depende de considerar todo contador
nativo como vazamento. Evidência: `evidencias/perf-depois/lifecycle-focus-final`.

A mesma bateria ocultou realmente a aba por 300 s em outra aba do Chromium.
Na volta, a leitura aceitou uma versão de entrega 6→7 instalada no servidor
do fixture enquanto oculta, sem erro, replay da trajetória nem criação de
outro mapa. Não há aceite temporal dessa bateria: ela coexistiu com QA
funcional e contratos do menu. O histórico de resultados preserva esse limite.

A auditoria histórica da primeira abertura encontrou duas fronteiras com
fallback vazio: inspetor e simulação de endereço. O smoke funcional abriu
trinta linhas do histórico e o primeiro recibo, preservou o mapa em
tema/hover/seleção/dinheiro e não executou mutações. A falta de estado visível
durante o download foi corrigida depois, nos commits de painéis frios e
compactação. O candidato `3d8f30f6` passou o smoke compilado frio 6/6 descrito
no início deste relatório. O número de 435 ms de uma rodada concorrente
permanece diagnóstico e não é convertido em aceite temporal.

## Frames do artefato 3d e causa medida nos tiles

A referência Linux desta rodada é um container no mesmo computador Windows,
limitado a quatro CPUs e 4 GiB, Chromium 154.0.8037.57 e renderização por software.
Ela não representa uma GPU integrada física nem o monitor Windows de 179 Hz.
A rede externa está bloqueada; o Leaflet mantém seus tiles e o tratamento de
falhas, mas este ensaio não certifica um provedor externo de mapas.

As quinze rodadas de qualidade, cinco por modo Completo/Leve/Automático após
um aquecimento por célula, conservaram 141 comandos habilitados e não tiveram
long tasks durante os gestos. O p95 de rAF ficou entre 16,7 e 16,8 ms. Esse
controle sem trace permanece separado das quinze capturas instrumentadas de
trabalho por quadro: rAF não confirma apresentação nem contabiliza o trabalho
fora dos callbacks de animação.

As capturas completas não aprovaram os orçamentos de quadro. No modo Completo,
o p95 do limite conservador de script/estilo/layout entre DrawFrames ficou
entre 9,42 e 9,93 ms; o p95 dos intervalos de DrawFrame ficou entre 24,13 e
26,06 ms. O subtotal inclui SDK, instrumento e trabalho desconhecido; exceder
4 ms nesse subtotal não prova a parcela exata do aplicativo, mas também não
permite aprová-la contando somente os callbacks rAF, cujo p95 era cerca de
0,4 ms. Eventos e intervalos integrais foram preservados, sem dividir uma
tarefa longa em janelas de 16,7 ms nem descontar instrumentação.

A decomposição do pan revelou milhares de eventos de transição. Um controle
predeclarado, com um aquecimento e uma rodada medida por lado, contou os alvos
e removeu somente a transição CSS de opacidade dos tiles no segundo lado.
O Leaflet já interpola essa propriedade por rAF; cada escrita reiniciava uma
segunda interpolação CSS de 160 ms. O controle preservou o fade nativo, o
filtro de tema, o zoom, sessenta marcadores e dois canvases.

| Diagnóstico do mesmo pan | CSS anterior | Apenas fade nativo |
|---|---:|---:|
| Eventos de opacity nos tiles | 4.553 | 0 |
| Eventos de transição totais na janela | 5.529 | 970 |
| Chamadas React durante o pan | 15.450 | 3.359 |
| União de tempo dessas chamadas | 78,863 ms | 25,928 ms |
| União de EventDispatch | 193,126 ms | 107,381 ms |
| União de recalcular estilo | 146,699 ms | 125,015 ms |
| Limite conservador por DrawFrame no pan, p95 | 11,216 ms | 10,407 ms |

A correção elimina uma causa mensurada sem bloquear propagação de eventos ou
retirar animação. O teste montado do tema e da câmera passou, incluindo a
preferência de movimento reduzido. Ela não basta, isoladamente, para aprovar
os frames: esta dupla é diagnóstica, e seu custo residual continua explícito.
O novo artefato reunirá esta mudança e o disclosure dos destinos leves, que
remove botões invisíveis da ordem de Tab e só monta a lista ao abri-la.
As medições de `3d8f30f6` mantêm sua identidade e não serão renomeadas como
resultados desse novo bundle.

Evidências: `evidencias/perf-depois/linux-controlado-final/frames/summary.json`,
`frames/full/analysis/explanation-1.json`, `frames/full/analysis/event-types-1.json`
e `evidencias/perf-depois/linux-controlado-final/transition-control/summary.json`.
O plano, os hashes, ambos os resultados e os intervalos completos estão na
pasta `transition-control`; o teste focal está em
`evidencias/testes/leaflet-native-opacity.tap`.

A comparação dos custos integrais da mesma captura também distingue um
benefício real do modo Leve em repouso. Nas cinco janelas de dez segundos,
script foi de 72,78–79,01 ms no Leve contra 80,64–87,20 ms no Completo;
os callbacks rAF acumulados, incluindo SDK, foram de 30,9–37,0 ms contra
38,1–44,2 ms. A união conservadora de script/estilo por draws teve mediana
de 206,07 ms no Leve e 233,52 ms no Completo, cerca de 11,8% menos. Isso é
uma comparação de trabalho acumulado em janelas equivalentes, não aprovação
do orçamento por quadro pela média. Durante os gestos, quatro rodadas Leve
custaram menos e uma mais; os p95 de frame permanecem independentes e sem
aprovação. Os valores completos, a duração de cada janela e as cinco medidas
por modo estão em `evidencias/perf-depois/linux-controlado-final/frames/mode-integrals.json`.
