# Método da bateria final da Central V4

**Encerramento:** em 29/09/2026, o usuário pediu concluir segurança e adiar
a continuação de desempenho. Nenhuma bateria está em execução. Este arquivo
preserva o plano e suas revisões históricas; etapas planejadas não são
resultados. O último produto medido é 3935f6a9, descrito em
[retomar-desempenho.md](../retomar-desempenho.md). Provas incompletas e
resultados acima dos orçamentos continuam explícitos.

Este roteiro foi declarado antes da execução final. Os resultados serão
registrados nos arquivos de cada célula; este plano não representa aprovação.

## Artefatos e ambientes

- Antes: build limpo de `ccd7f6d10762b8fa447a485fa88ac2891c94b6f4`,
  `.tmp/central-v4-before-dist`, index SHA256
  `f2f9b14add1ee6154e18bfeab24c7bf31c311f7ba5169f952c3170f1552d934b`.
- Depois: `.tmp/central-v4-3d8f30f6-dist`, fonte/build
  `3d8f30f6dbf6788fe1e0ac3aa01471fc6e207453`, index SHA256
  `fc8ee41874b6bc29d1b30c27c82ce1e7ba8fa77f0476eee2cc482540654d0319`.
  O manifesto em `perf-depois/central-v4-3d8f30f6-dist/artifact.json`
  contém 482 hashes e a comparação da cópia antes/depois.
- Windows: Ryzen 7 5700G, 16 processadores lógicos, cerca de 16 GB de RAM,
  Chrome 154.0.8037.58, GPU por hardware solicitada. O CDP deve confirmar
  RTX 3070 Ti/ANGLE/D3D11 em cada relatório. O monitor foi observado em
  179 Hz; não se presume 60 Hz.
- Linux: Docker Desktop local, kernel WSL2, Chrome 154.0.8037.57, software,
  quatro CPUs com afinidade 0–3, 4 GiB, shm de 1 GiB. Rede externa desligada;
  os tiles externos ficam ausentes. `limits.json` verifica os cgroups.
  Esse ambiente compartilha o host Windows, portanto todas as baterias
  temporais são sequenciais.

Nunca se calcula melhora comparando um lado Windows com outro Linux. As
primeiras medições Windows com GPU desabilitada e build parcialmente alterado
permanecem históricas. Os comandos históricos também precedem o controle de
hit-test e não substituem a comparação final.

## Amostragem e ordem

Todos os perfis usam seed 7, viewport 1440×900, o mesmo gerador e roteiro
nos dois lados de cada comparação. Os timestamps de negócio são relativos
ao início do cenário e continuam correndo. Cada célula possui **um aquecimento
descartado e cinco medições**, identificados no JSON. Não selecionar uma
rodada favorável nem substituir p95 pela média ou mediana.

1. Windows GPU: estresse posterior, para decidir cedo se há falha de produto.
   Em seguida pico/estresse anteriores e pico posterior.
2. Controle Windows estresse posterior sem LoAF, separado da amostra anterior.
3. Windows GPU: despacho e recolhimento, parado/em movimento, latências
   0/800/3000 ms, antes e depois.
4. Windows GPU: completo/leve/automático, primeiras aberturas de Histórico e
   Recibo com trinta linhas canônicas, e localidade de tema/hover/seleção/dinheiro.
5. Linux software: perfis 0/10/60/250/1000 antes/depois, qualidade posterior
   sem trace e captura separada de frames em completo/leve/automático.
6. Controle adicional Windows GPU com geometria por referência nos dois
   artefatos, pico/estresse. Preserva as coordenadas; não substitui nem apaga
   resultados do transporte legado principal.

O perfil vazio não inventa seleção/rolagem de itens inexistentes. Contadores,
cardinalidade, preservação dos fatos e comandos disponíveis são conferidos
nos cenários funcionais e nos relatórios. Os fixtures usam API sintética;
integração PostgreSQL e operação externa são provas diferentes.

## Instrumentação e limites

A doca Windows primária usa um observador Long Animation Frame limitado a
256 entradas por janela nos dois artefatos. Seu propósito é atribuir o evento
exato, sem inferir a causa a partir de uma repetição posterior. O controle
estresse sem esse observador é separado. Nenhum tempo é descontado para
aprovar uma experiência percebida; ausência de LoAF não significa causa
externa. Se faltar atribuição, o resultado permanece desconhecido.

Os traces de frames não usam amostragem de CPU ou pilhas de invalidação.
São execuções instrumentadas separadas. A sonda rAF mede cada callback inteiro,
agrupa pelo timestamp nativo e não divide uma tarefa longa por vários frames.
O controle positivo de 100 + 10 ms exige 110 ms no mesmo grupo. A união do
trabalho do renderer evita dupla contagem de chamadas aninhadas. BeginFrame
descreve oportunidades; DrawFrame e apresentação descrevem outros marcos.
Não aprovar trabalho próprio por frame usando somente a média ou um callback
rAF barato. Comparar o custo observado da instrumentação com a célula de
qualidade sem trace no mesmo ambiente, sem subtração automática.

O proxy `rAF + MessageChannel` e a primeira mutação DOM são preservados como
tais. Event Timing e apresentação têm campos separados. Quando o navegador
omitir Event Timing, o complemento de trace deve correlacionar o evento
nativo exato, frame/node/interaction/type, processamento e apresentação no
mesmo track; não vale o primeiro DrawFrame próximo. O helper revisado foi
copiado sem alterações, SHA256
`f2f652002882627c95272d09bffa78758c41f48dd501a9de3d767d2ef28b76f5`.
Fechamentos ausentes ou ambíguos permanecem desconhecidos.

O suplemento de digitação conserva as oito teclas zero e o caminho de lista
cheia até vazia, com uma captura por tecla. Registra o input nativo e o valor
observado antes da apresentação exata de keydown/keypress; o endpoint de keyup
sem necessidade de pintura permanece separado. A captura e a espera de 350 ms
entre teclas mudam a cadência, por isso essa prova é complementar e não
substitui a amostra principal sem trace. Os arquivos brutos permanecem locais.
Essa correlação comprova o valor do input; não comprova que todos os resultados
filtrados já foram apresentados. A completude dos resultados e a paginação
têm testes funcionais próprios.

Orçamentos dos documentos: feedback visual p95 ≤100 ms, interação crítica
p95 ≤200 ms, trabalho próprio por frame p95 ≤4 ms na referência, nenhuma
tarefa própria ≥100 ms após aquecimento e nenhuma pausa de mapa/SDK ≥250 ms.
Todas as tarefas ≥50 ms são investigadas. Cadência de 60 Hz e modos leves
precisam ser observados no ambiente correspondente; 179 Hz não é 60 Hz.

## Ensaios frios e reprodução

Às 16:43 UTC, a ordem restante foi ajustada antes da execução: qualidade
Linux sem trace e os três modos de frames foram antecipados à nova matriz
de comandos. O objetivo é detectar eventual falha do orçamento de trabalho
por frame antes de repetir interações longas. Nenhuma célula ou amostra foi
dispensada; os dois blocos continuam sequenciais no mesmo host.

Cada primeira abertura usa contexto de navegador isolado, cache HTTP
desativado e bypass de service worker limitado ao target antes da navegação.
Não altera perfil do usuário nem comportamento de produção. O smoke funcional
pausa o primeiro asset do inspetor, simulador e cadastro, verifica status
localizado/fechamento durante a espera e impede reabertura tardia em pt-BR/en-US.
Esse bloqueio deliberado não é usado como medição de latência. Tentativas
anteriores sem isolamento completo permanecem diagnósticas.

No ensaio frio temporal, feedback e conteúdo devem estar ausentes antes do
gesto. O observador exige conexão, geometria visível e opacidade maior que
zero em toda a cadeia de ancestrais. Uma amostragem rAF limitada ao gesto
complementa MutationObserver para observar a transição CSS de opacidade;
seu número de chamadas e custo são registrados, sem desconto. A linha do
tempo é limitada a 128 mudanças e falha em caso de estouro. O suplemento
liga o estado DOM visível à apresentação exata do mesmo clique; caso essa
ligação falte, não transforma a existência posterior do painel em aprovação.

Cada resumo exige cinco resultados válidos por célula e, na digitação,
cinco resultados por posição da tecla. O p95 usa nearest rank; para cinco
amostras corresponde ao máximo. Valores ausentes não são descartados para
reduzir o denominador. O Event Timing escolhido por proximidade de uma
janela antiga permanece apenas diagnóstico; o aceite usa a correlação exata.

A primeira tentativa pareada de comandos terminou às 16:31:23 UTC, mas é
inválida: o preparo selecionava o primeiro botão montado e não encontrou
Despachar na primeira página do candidato. O exit 0 do instrumento não
representa aprovação. Seus resultados e logs permanecem preservados. A
repetição deverá fixar os mesmos IDs canônicos antes/depois, preparar a busca
da mesma forma e exigir hit-test e comando efetivo para cada intenção.

Os helpers ficam arquivados em `tools/central-v4`, com hashes e instruções
para copiá-los para `restaurant-os/.tmp`. Os supervisores registram os comandos
efetivos, PIDs, heartbeat e exit. Builds e testes ficam parados durante a
medição, assim como outros browsers de auditoria. Processos normais do host
permanecem e seus custos não são apagados dos resultados.

Os traces e heaps brutos ficam locais; relatórios sanitizados registram seus
hashes. A hora de retenção em `1b0f1c53` e o complemento de foco/aba oculta em
`73bcc5fb` mantêm identidades próprias. Esses recursos não são reabertos ou
renomeados para fabricar uma hora no candidato final.

## Ajuste causal e confirmação do próximo artefato

Às 17:09 UTC, após encerrar e analisar as quinze capturas de frames do pin
3d, foi predeclarado um controle de duas células: CSS original e retirada
somente da interpolação CSS de opacity nos tiles. Cada célula teve um
warm-up e uma rodada, mesma sonda e histograma limitado. O controle confirmou
os eventos redundantes e o custo associado; não substitui cinco rodadas de
aceite nem autoriza descontar overhead. O patch conserva o fade nativo do
Leaflet, zoom, filtro de tema, marcadores, rotas e comandos. O disclosure
acessível dos destinos é outra mudança explícita de DOM; o novo pin deverá
ser medido com identidade própria.

Para distinguir custo de captura e cadência, o próximo controle pareado usa
somente as categorias de frame e marcas no primeiro braço, mantendo a sonda
rAF integral. O segundo braço mantém o trace completo já utilizado, sem
CPU profiler nem rastreamento de invalidações. São um aquecimento e uma
medida por braço, na mesma referência Linux e pin final. O braço mínimo não
mede trabalho próprio e nunca transformará ausência de eventos em zero.
A confirmação do orçamento continuará a exigir cinco medidas; nenhum delta
de instrumentação será subtraído automaticamente.

A repetição nova de comandos usa alvos canônicos e a mesma busca nativa dos
dois lados. O smoke anterior já confirmou IDs, hit-test e corpos. O novo
suplemento acrescenta três provas de apresentação por página: abrir o
planejador, confirmar o despacho e recolher. Nas células móveis, depois de
ligar o trace, uma roda nativa sobre o mapa inicia zoom; o alvo é revalidado
sem scroll, e o pointerdown do comando precisa ocorrer com motivo camera e
classe nativa de animação ativos. A roda é registrada separadamente dos
três eventos do clique. Câmera parada não será aceita como cenário móvel.
O SHA do chamador gerado, ainda não executado ao preparar esta seção, é
`c3b5236707ec54792dd52ad94c529f9d048269a80f9a5a5c9e8d1383a6f52537`;
o join exato f2f652 permanece congelado. A primeira execução será um smoke
pareado separado antes das cinco medidas de cada célula.
