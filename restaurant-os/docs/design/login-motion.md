# Motion do login

O painel visual do login mostra a marca do Restaurant OS se abrindo nas quatro
estações da operação, em ilustração chapada sobre papel. Os quatro cantos da
marca puxam as janelas de Salão, Cozinha, Caixa e Entrega. O anel vira uma
rosca, um pedido percorre as estações (chega, cozinha, pronto, entregue, pago)
acendendo os segmentos, e tudo volta a ser a marca. São 16 s a 30 fps, em laço
sem corte. A linguagem visual parte de uma referência aprovada pelo dono
(ilustração modular em traço fino); os desenhos são originais.

Desde 09/10/2026 o filme roda **ao vivo em vetor** no navegador (antes era um
vídeo H.264): nítido em qualquer densidade de tela, sem baixar vídeo, e com o
thread principal fazendo só o mínimo por quadro.

## Fonte única

O motor e a arte moram no app: `apps/web/src/auth/brand-motion/`
(`engine.js`, `film.js`, `style.js`, `layout-final.mjs`, `art-loader.js`,
`placeholders.js`, `art/*.mjs`). As ferramentas de `art/login-motion-flat/`
(palco, captura, validação, revisão, exportação) importam daqui; o `README.md`
de lá tem os comandos, o roteiro (`03-storyboard-final.md`) e a gramática visual
(`01-estilo.md`). Paleta: terracota da marca (`#c33c18`), creme, carvão, apoio em
sálvia e mostarda.

`film.js` expõe o quadro em **52 camadas estáveis** (`LAYER_KEYS`: raios, pronto,
pontas, cada janela, a silhueta de cada bloco, cada peça da constelação, cliques,
nós, cantos, rosca, ficha, ponto, batida, nós da borda, figurantes). `draw()`
continua devolvendo o quadro inteiro byte a byte igual ao de antes (provado nos
1.924 quadros dos quatro modos), e `layers(f, ctxFor)` devolve uma string por
camada, cada uma com os próprios recortes e ids no espaço `lm<camada>-k<n>`.

## Arquitetura ao vivo

```
LoginMotion.tsx ── pôster SVG (quadro 382) é o LCP ── política ok + ocioso ──┐
                                                                             │ new Worker (módulo)
login-motion.worker.js: buildFilm + motion-frames.js ───────────────────────┘
   "key"     as 52 camadas do quadro 382
   "patches" os 480 remendos (382→383 … 381→382), em lotes de 8 e 24 quadros
   "done"    o thread principal encerra o worker (o filme só existe enquanto calcula)
player.ts (thread principal): um <svg data-k> por camada, numa shadow root
   monta a abertura em fatias de 12 KB por quadro, DEBAIXO do pôster opaco,
   troca o pôster por visibility e, a 30 fps, aplica só as operações do quadro
```

- **Remendos por árvore** (`motion-frames.js`): para cada camada que mudou, o
  worker compara a árvore SVG do quadro anterior com a do novo e emite operações
  de DOM baratas — `setAttribute` (o caso comum), `removeAttribute`, inserir e
  remover irmãos, envolver e desenvolver (a camada que entra ou sai ganha ou perde
  até três pais, ou vários irmãos ganham um pai), e só onde algo realmente nasce,
  markup novo. No laço inteiro: 10.998 `setAttribute` e ~0,8 KB de markup por
  quadro no p95 (o recorte por janela inteira dava 9,6 KB).
- **Um `<svg>` por camada**, empilhados na ordem de desenho: dentro de um `<svg>`
  o Blink repinta a árvore inteira quando qualquer elemento muda (filho de SVG
  não tem camada de pintura); cada `<svg>` posicionado é uma camada de pintura
  própria e a que não mudou é reaproveitada inteira (Paint p50 1,02 → 0,28 ms,
  medidos com as mesmas categorias de traço).
- **Shadow root**: cada atributo que muda recalcula o estilo do elemento, e no
  documento isso o casava contra a folha global inteira do app (~14 µs por
  elemento). Na shadow root só vale uma regra; os `url(#id)` resolvem nela
  (estilo p95 0,60 → 0,34 ms, idem). Como o WebKit já teve defeitos justamente em
  `url(#id)` dentro de shadow root, uma sonda de um teste de clique (um retângulo
  recortado pela metade) confere uma vez por página; sem prova (ou enquanto uma
  transição de entrada bloqueia o clique, até ~0,5 s), as camadas ficam direto no
  host: o mesmo desenho, com o estilo um pouco mais caro.
- **30 fps de verdade**: o rAF de cada quadro é armado por um timer ~6 ms antes
  da hora (sem rAF nem passagem de renderização no meio, a 60, 120 ou 144 Hz);
  esse timer também analisa o markup do quadro seguinte
  (`Range.createContextualFragment`), e o quadro só encaixa nós prontos. Quadro
  atrasado aplica os perdidos **compostos** numa tarefa só (uma pintura): dentro
  de cada camada só o último valor de cada atributo é escrito, e uma operação
  estrutural descarrega antes o que estava pendente — o resultado é o mesmo de
  aplicar quadro a quadro (provado numa volta inteira de saltos de 2 e 3). Nunca
  acumula atraso; até meio segundo de quadros sai junto, e uma travada maior (o
  thread principal ficou preso esse tempo todo) retoma do lugar em vez de virar ela
  mesma uma tarefa longa. Num CPU lento a antecedência cresce sozinha até um rAF por
  vsync e só volta devagar (0,25 ms por quadro em dia), para não oscilar.
- **Erro não congela**: se qualquer passo do laço lançar (uma operação malformada,
  um nó de camada que uma extensão removeu), o pôster volta, o worker é encerrado
  e não há nova tentativa — nada fica parado no meio de um quadro.
- **Fora do caminho crítico**: o worker é um asset próprio
  (`assets/login-motion.worker-<hash>.js`, 46 KB gzip / 44 KB brotli), pedido só
  depois do pôster pintado e do navegador ocioso, fora do entry e fora do
  precache do PWA (`pwa-policy.mjs`, `withoutLoginMotion`).

## Comportamento no navegador

`apps/web/src/auth/LoginMotion.tsx` mostra o pôster primeiro (`login-motion-poster.svg`,
o quadro 382 em vetor, `fetchpriority="high"`: é o LCP) e só cria o worker
depois que a política de desempenho do aparelho resolve, o pôster pintou e o
navegador fica ocioso. Movimento reduzido, Save-Data, o modo leve **escolhido
pela pessoa** em Configurações, a faixa de 140 px (celular com tela baixa),
política ainda não resolvida e navegador sem worker de módulo ficam no pôster,
sem worker. Aba oculta, painel fora da tela (IntersectionObserver) e teclado do
celular (`data-auth-keyboard`) pausam. Erro no worker ou no laço volta ao pôster
sem tentar de novo.

**Modo leve automático não segura o filme** (10/10/2026). Todo Mac que não prova
ter chip Apple entra em `data-ros-power="lite"` (`lib/power-mode.js`; o Brave
esconde a arquitetura), e até aqui o login tratava isso como "só pôster": no
MacBook Pro Intel do dono, no app de Mac e no Brave, a animação nunca rodava. O
modo leve existe para desligar decoração que refaz estilo e pintura para sempre;
este filme troca poucos atributos por quadro, repinta ~9 % do painel e para
sozinho quando ninguém mexe. Só a preferência gravada (`readPowerPreference() ===
"lite"`) mantém o pôster. Medido como o Mac vê (MacIntel, arquitetura vazia, tela
2×, CPU 4×, 15 s): modo leve ligado, 52 camadas ao vivo, pior intervalo entre
quadros 11 ms.

**Vigia de ritmo** (a rede de segurança dessa abertura): em janelas de 3 s, se mais
de 40 % dos quadros tiveram de ser pulados (compostos num tick posterior) em duas
janelas seguidas, o aparelho não segura 30 fps aqui — o filme desiste sozinho,
volta ao pôster e não tenta de novo nesta página. Na bancada de CPU 4× só ~7 %
dos quadros saem compostos.

**Pausa automática por inatividade** (terminal de restaurante com o login aberto o
dia todo): depois de 60 s sem interação — movimento ou toque do ponteiro, tecla,
roda, toque, foco num campo do formulário — o filme termina a volta e **para no
quadro montado (382)**, o mesmo do pôster. Parado, não custa nada: nenhum rAF,
nenhum timer, só os ouvintes passivos de entrada (medido: 0 quadros de animação em
5 s; o thread principal da página ficou 0,14 % ocupado, com os timers do próprio
app). Qualquer interação retoma suavemente do 382 (o clímax parado). A contagem
mora no próprio tick (não há timer de inatividade). Não se confunde com a pausa
da pessoa: o botão continua dizendo "pausar", e uma interação não desfaz uma pausa
escolhida.

**Pausar** (WCAG 2.2.2): o botão de 44 px continua existindo, na ordem de
tabulação e com `aria-label`, mas **escondido até precisar** (decisão do dono):
aparece com transição suave quando o mouse passa sobre o painel da ilustração,
quando recebe foco pelo teclado (`:focus-visible`) ou, em tela de toque (sem
hover), por 4 s depois de um toque no painel. Sem hover, o botão invisível não
aceita o toque que o revela: ele só passa a aceitar toques depois que o clique
daquele primeiro toque caiu no painel (`data-motion-armed`; num toque o navegador
mira o clique depois do `touchend`, quando o botão já estaria vivo). Medido com
toque emulado: 1º toque revela sem pausar, 2º pausa, 3º retoma. A pausa escolhida
pela pessoa persiste enquanto o login está aberto.

`apps/web/serve.mjs` continua atendendo `Range` em MP4 (inofensivo).

## Enquadramento

O pôster e o SVG ao vivo dividem a mesma caixa (`.login-motion-art`, unidades de
container da cena). O master é um quadrado de 1440 sobre o mesmo papel do
painel, então as bordas dele nunca aparecem e só o **cacho montado** é
enquadrado (x 262–1336, y 320–1050; centro 799, 685 = 55,49 % / 47,57 % do lado).

- **Desktop**: a escala de antes (o lado é a maior dimensão do painel), com teto
  para o cacho caber em 90 % da largura e na **faixa livre** entre a marca (e o
  pausar) em cima e o título embaixo, com 25 px de folga de cada um. As alturas vêm
  do próprio CSS do login: marca = padding do painel + 23,25 px (15 px × 1,55),
  pausar = 24 + 44 px, título = 2 linhas × 1,08 × o tamanho dele
  (`--auth-visual-pad` e `--auth-title-size` são as mesmas variáveis do painel e do
  título). No laço inteiro o desenho (caixa de cada camada) vai de y 283 a 1052 do
  master. O centro do cacho fica no meio da largura e a **51 % da altura** quando
  cabe (antes ficava em ~46 %: "um pouco pra cima"); quando não cabe, o mais perto
  disso que a faixa deixa. Em 1920×1080, 1440×900, 1366×768 e 1024×768 nada muda
  (mesma escala, centro a 51 %); nas janelas baixas o cacho encolhe e sobe só o
  necessário (1366×657, a janela real de um notebook de 1366×768 com a barra do
  navegador: centro a 47,9 %).
- **Pixel inteiro**: a caixa da arte cai em pixel inteiro (`round()` dentro de
  `@supports`; onde não existe, fica a posição fracionária). O `<img>` do pôster
  encaixa no pixel sozinho e o SVG não: com posição fracionária, 3,1–3,6 % dos
  pixels do painel mudavam na troca pôster → ao vivo; agora ≤ 0,0004 % (serrilhado).
- **Tablet em pé** (≥ 821 px em retrato): o recorte centrado de antes, sem o teto
  da largura (que o reduziria a um selo); a faixa livre continua valendo.
- **Celular** (≤ 820 px, faixas de 240, 200 e 140 px): o master na largura toda e
  a linha 830 na borda de baixo da faixa (`top: calc(100cqh - 57.6389cqw)`, a
  mesma regra medida de antes, agora sem um número por faixa); a marca vira um
  disco de 44 px só com o símbolo.

## Medidas (09/10/2026, Windows, Chrome headless, `dist` servido pelo `serve.mjs`)

`node restaurant-os/apps/web/scripts/bench-login-motion.mjs` (depois do build):

| Medida | 1× CPU | 4× CPU | Meta |
| --- | --- | --- | --- |
| Aplicar remendo + estilo + layout, por quadro (p50 / p95) | 0,30 / 0,72 ms | 1,40 / 3,07 ms | p95 ≤ 1 / ≤ 4 ms |
| Tarefa inteira do quadro no thread principal (+ pré-pintura, pintura, layerize, commit) p50 / p95 | 1,06 / 1,70 ms | 4,48 / 7,51 ms | — |
| Quadros com pintura própria em dois laços (960) | 917 | 893 (o resto sai composto, sem atraso) | — |
| Tarefa mais longa: arranque (desde o worker) / laço | 5,6 / 3,3 ms | 15,8 / 19,2 ms | < 50 ms |
| Área redesenhada por quadro (root_damage_rect do compositor, p50 / p95) | 8,8 % / 9,8 % do painel | — | só o que mudou |
| Ocupação do thread principal no laço | 4,4 % | 20,5 % | — |
| Parado por inatividade (5 s) | 0 quadros de animação, 0,13 % do thread principal (timers do app) | — | sem custo |
| Worker: heap no pico (vive ~0,6 s; varia 21–26 MB entre execuções) | 26,3 MB | 23,7 MB | — |
| Página com motion − só pôster (heap, depois de GC) | +1,2 MB | +1,1 MB | — |
| Memória total do motion | 27,4 MB | — | ≤ ~30 MB |
| Download extra (worker) | 46,4 KB gzip / 43,6 KB brotli | | ≤ ~120 KB |
| Troca pôster → ao vivo (pixels do painel > 16 níveis) | ≤ 0,0004 % (era 3,1–3,6 %) | | serrilhado |
| LCP | o pôster SVG (~0,86 s, local) | | |
| Pôster → ao vivo | ~1,0 s depois da navegação | | |

Num CPU 4× mais lento o ritmo fica num rAF por vsync (a antecedência do armamento
cresce e volta devagar): mais ticks sem quadro, menos quadros em dobro.

Os tempos por quadro vêm de um traço só com `devtools.timeline` e `toplevel`
(as categorias detalhadas somam custo próprio à medida) em dois laços inteiros;
a área redesenhada, de um terceiro laço com as categorias do `viz`. O Chrome sem
cabeça dispara rAF a ~180 Hz: os ticks sem quadro (`noopTickMs`) ficam fora da
média por quadro. As tarefas longas antes do worker são o app subindo (0,7–0,8 s
antes).

Qualidade: o worker de produção + o `player.ts` desenhando em 2880 px contra
`art/login-motion-flat/render/frames` (q 0, 100, 140, 226, 324, 362, 382), com o
mesmo rasterizador da captura: diferença média ≤ 0,009 nível por canal, ≤ 0,014 %
dos pixels acima de 16 níveis (bordas antisserrilhadas); nenhum elemento a mais
ou a menos. Enquadramento (compostos em `<out>/login-<W>x<H>.png`): centro do cacho
a 50 % × 51 % em 1920×1080, 1440×900, 1366×768, 1024×768 e 834×1194, e nas janelas
baixas o mais perto que a faixa deixa (1440×760 49,3 %; 1366×657, 1280×600, 1280×590
e 1280×560 47,6–47,9 %). No laço inteiro (caixa de cada camada, quadro a quadro) a
folga mínima no desktop é de 26 px até a marca, 35 px até o título e 136 px até o
pausar (meta: 24 px). Em 390×844 e 375×667 a linha 830 cai na borda da faixa.

O orçamento `check:web:bundle` da rota `delivery` está no limite desde antes deste
trabalho (HEAD medido igual-por-igual: 399,98 / 400 KiB). Nenhum código do motion
entra nela; mudar o código do login renomeia os chunks (hash do conteúdo), e o mapa
de preload do entry, que lista esses nomes, varia dezenas de bytes. Num build
intermediário isso deu 400,01; no build final, 399,99 (passa).

## Provas

- `apps/web/src/lib/login-motion-patches.behavior.test.mjs`: os 480 quadros
  refeitos a partir das operações (com e sem o markup pré-analisado, na shadow
  root e direto no host) são iguais, camada por camada, ao quadro desenhado do
  zero; as camadas juntas desenham o mesmo que o master; saltos de vários quadros
  caem no mesmo quadro; a sonda da shadow root não deixa rastro nem chuta.
  (`test-support/component-harness.mjs` troca `import.meta.url` pela URL do
  arquivo: o `new Worker(new URL(..., import.meta.url))` do Vite carrega nos testes
  que montam o login, onde não há Worker e o pôster fica.)
- `apps/web/src/lib/login-motion.behavior.test.mjs`: pôster primeiro, worker só
  depois de pôster + política + ocioso, políticas sem worker, só os grupos que
  mudaram são tocados, 30 fps sem atraso, pausas, falha do worker, exceção no laço
  (operação malformada, abertura que não monta) volta ao pôster sem tentar de novo,
  inatividade: termina a volta, para no 382 sem rAF nem timer e acorda com uma
  interação (sem desfazer a pausa da pessoa), toque revela o pausar sem apertá-lo,
  bytes = versão do pôster, nenhum vídeo.
- `apps/web/src/lib/login-ilustracao-cabe-na-tela.contract.test.mjs`: painel em
  papel, pôster vetorial autocontido, pausar escondido até hover/foco/toque e sem
  aceitar o toque que o revela, faixa livre (a conta da regra, 10 tamanhos com
  ≥ 24 px de folga), pixel inteiro, celular.
- `apps/web/src/lib/pwa-policy.behavior.test.mjs`: o worker fica fora do precache.
- `apps/web/scripts/bench-login-motion.mjs`: as medidas acima (sai com 1 se uma
  meta falhar).
