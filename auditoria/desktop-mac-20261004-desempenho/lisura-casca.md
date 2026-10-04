# MaWall Desktop no Mac Intel: lisura do shell, passe 2 (04/10/2026)

Pedido: o Mac Intel tem que ficar "liso liso liso". Este passe cuida só do **shell** (`restaurant-os/apps/desktop`, Electron 44.4.4): abrir até o primeiro quadro do painel, janela ao vivo (redimensionar e mover) e memória depois de 10 minutos. O passe 1 está em `shell.md`; o painel (`apps/web`) tem a própria medição nesta pasta.

**Não há Mac aqui.** Tudo foi medido no Electron 44.4.4 real, no Windows 11 desta máquina (Ryzen 7 5700G), com o `main.cjs` de verdade e o Mac emulado só dentro dele (`process.platform = 'darwin'`), como no passe 1. Para chegar perto de um MacBook Intel de 2 núcleos, o Electron inteiro roda preso a **2 núcleos** (afinidade 0x5, herdada por GPU, páginas e rede) e, no redimensionamento, o painel roda com a **CPU 4x mais lenta** (CDP). Os números absolutos não são os de um Mac; as comparações entre variantes na mesma bancada, sim. O que só um Mac responde está no fim.

## Resposta curta

- **A janela aparece ~0,5 s antes**: de ~0,9 s para **0,38 s** depois do lançamento (2 núcleos, mediana de 20), já com o fundo do último tema, sem clarão.
- **Acabou a tela vazia entre o logotipo e o painel**: eram ~100 ms (até 239 ms) em toda abertura; agora a abertura sai junto com o primeiro quadro do painel (mediana −4 ms, pior caso 44 ms).
- **O primeiro quadro do painel ficou onde estava** (FCP 1346 ms no HEAD, 1407 no passe 1, 1399 agora): mostrar a janela cedo custava ~70 ms ao painel em 2 núcleos, e esse custo foi pago de volta tirando a tela de abertura de um processo próprio (um processo por site, ~150 ms). O LCP da tela de entrada ficou 78 ms acima do HEAD; é o preço medido da janela na hora.
- **Um processo a menos**: o service worker do painel, que no app instalado rodava num processo próprio (~120 MB de working set, ~30 MB privados) desde a abertura, agora roda no processo do painel; a abertura e Dispositivos usam o processo da barra (Dispositivos abre em 219 ms em vez de 391 ms).
- **Cache**: nada no app limpa cache; o HTTP e o service worker entregam os 43 scripts da abertura sem um byte de rede. O cache de código do V8 **não** serve ao painel (módulos ES em streaming nunca o reaproveitam no Chromium 152, provado numa reprodução mínima), e nenhuma chave do shell resolve: desligar o streaming dobrou a compilação no fio principal. Fica tudo no padrão.
- **Redimensionar**: o shell já está no mínimo (um `setBounds` por view por evento, nenhum `setVisible`, nenhuma mensagem à barra, ~1,3 ms por evento); com o painel 4x mais lento, 21 quadros/s no Salão e 31–41 em Pedidos em todas as variantes, Windows incluído. O limite é o painel: 321 ms de recálculo de estilo em 66 redimensionamentos (unidades `vw`/`dvh`/`@container`), recado abaixo.
- **Memória depois de 10 min**: 6 processos (2 páginas), ~330 MB privados, os mesmos do HEAD; nada sobrando (abertura destruída, sem DevTools, sem processo de reserva). Com a janela no Dock, 0,9% de um núcleo contra 39% no HEAD (regra do passe 1, conferida aqui com o painel de verdade).
- **Windows**: mesmo caminho e mesma medida do HEAD (janela espera a barra e a abertura, abertura sai no `did-finish-load`, barra e abertura em processos separados, nenhuma chave nova).

## O que mudou no shell (só no Mac; Windows igual, byte a byte no caminho dele)

1. **A janela aparece na hora** (`openMacWindow` em `src/main.cjs`). O pedido do painel sai primeiro, depois as páginas locais e o menu do aplicativo, e a janela é mostrada sem esperar a barra. A janela, as três views e a abertura já nascem com o fundo do último tema (`window-state.json`), então não há clarão branco. Bandeja, Dock e o resumo das impressoras vêm depois, fora do caminho do painel.
2. **A tela de abertura sai quando o painel já desenhou** (`dismissBootAfterFirstFrame`). Antes ela saía no `did-finish-load`, quando o React ainda está montando a tela e nada foi pintado: ficava uma tela vazia entre o logotipo e o painel. Agora o processo principal pede ao painel, num mundo isolado (1082, o painel não vê), um quadro e a tarefa seguinte; a abertura sai aí, ou em 1 s no máximo se o painel não desenhar.
3. **Um processo por site** (`--process-per-site`, todo Mac, em `chromiumSwitchesFor` de `src/perf.cjs`). A barra, a abertura e Dispositivos (as três em `mawall-local://desktop`, sessão `persist:mawall-local`) dividem um processo, e o service worker do painel roda no processo do painel. O painel continua sozinho no seu processo (outra sessão e outro site) e um iframe de outro site continua isolado. Nenhuma chave nova no Windows.

Testes: `node --test test/*.test.cjs` em `apps/desktop`, **149 de 149** no fim (140 do passe 1, +2 deste passe, +7 de outro agente que mexeu no mesmo diretório ao mesmo tempo, `src/quit-guard.cjs`, a caixa de erro ao sair; as mudanças convivem). Novos deste passe: a ordem da abertura no Mac (pedido do painel antes das páginas locais, janela visível com a barra e a abertura ainda carregando, fundo do tema, menu pronto, nada esperando 1,5 s) e no Windows (mesma ordem e a mesma espera de sempre); a abertura esperando o primeiro quadro (mundo 1082, `requestAnimationFrame`), saindo em 1 s com o painel travado, saindo na hora com a página indisponível e, no Windows, saindo no `did-finish-load` sem script nenhum no painel; a chave de processos (todo Mac, nunca no Windows, sem nada que desligue GPU, sandbox ou isolamento); e o script da espera rodado como o renderer rodaria.

## Abertura

### Como foi medido

`lisura-raw/app/harness.cjs`, cenário `abertura`: o Electron começa contado do instante antes do `Start-Process` (`launch.ps1`), em 2 núcleos, contra a **produção** (só GET, sem login, a tela de entrada, como qualquer pessoa abrindo o app), num perfil em que o service worker do painel já está instalado, como no app de verdade. Cada rodada alterna as variantes (a carga da máquina pesa igual em todas). "Janela" é o `show()` da janela; "FCP" e "LCP" vêm do próprio painel (paint timing e largest-contentful-paint); "tela vazia" é FCP menos o instante em que a abertura foi fechada (positivo = o logotipo sumiu antes de o painel pintar).

### Resultado final (medianas, ms desde o lançamento)

Rodadas finais (`bed`, `fin`, `fn2`), variantes alternadas, juntadas: HEAD n=14, passe 1 n=20, passe 2 n=20.

| variante | janela aparece | barra pronta | resposta do painel | FCP do painel | LCP | abertura sai | tela vazia |
|---|---|---|---|---|---|---|---|
| HEAD ff3bbbf9 | 872 (p90 1150) | 871 | 903 | 1346 (p90 1705) | 2210 | 1242 | 106 (até 154) |
| passe 1 | 928 (p90 1231) | 928 | 902 | 1407 (p90 1600) | 2209 | 1285 | 99 (até 239) |
| **passe 2** | **382** (p90 488) | 933 | 1102 | **1399** (p90 1713) | 2288 | 1396 | **−4** (até 44) |

"Resposta do painel" é o primeiro byte do HTML (o service worker atende a navegação). Ela chega ~200 ms mais tarde com a janela já visível: é a disputa de CPU descrita abaixo, que o FCP não sente porque a abertura deixou de ter processo próprio.

### As rodadas que decidiram (mediana de 6 cada)

| rodada | variante | janela | FCP do painel | LCP | tela vazia |
|---|---|---|---|---|---|
| 1 | passe 1 | 893 | 1429 | 2287 | 114 |
| 1 | janela na hora + abertura até o 1º quadro | 401 | 1531 | 2435 | −29 |
| 2 | passe 1 | 886 | 1395 | 2330 | 76 |
| 2 | janela na hora + abertura até o 1º quadro | 378 | 1463 | 2356 | −3 |
| 2 | controle: janela com a barra + abertura até o 1º quadro | 865 | 1384 | 2312 | −22 |
| 3 | passe 1 | 869 | 1421 | 2214 | 66 |
| 3 | janela na hora + abertura até o 1º quadro | 386 | 1420 | 2292 | −21 |
| 3 | sem tela de abertura (só para medir) | 384 | 1235 | 2201 | — |
| 4 | passe 1 | 928 | 1429 | 2260 | 104 |
| 4 | janela na hora + abertura até o 1º quadro | 386 | 1535 | 2445 | −9 |
| 4 | **+ um processo por site** | 395 | **1387** | 2268 | −4 |
| 4 | sem tela de abertura (só para medir) | 403 | 1256 | 2196 | — |

Leitura:

- Mostrar a janela na hora tira ~0,5 s da espera pela janela (de ~0,9 s para ~0,4 s), mas, sozinho, atrasava o primeiro quadro do painel em ~70 ms na média das 4 rodadas (+102, +68, −1, +106): com a janela visível, a GPU passa a desenhá-la enquanto o painel ainda carrega, e em 2 núcleos isso disputa CPU com o service worker e o painel (a resposta do painel chegava ~150–250 ms mais tarde).
- O que pesava de verdade era a **tela de abertura num processo próprio**: sem ela, o primeiro quadro do painel sai ~170 ms antes (1235–1256 contra 1420–1429). Tirar a tela de abertura muda o que a pessoa vê; dividir o processo da barra não muda nada na tela e devolveu a maior parte: com um processo por site, o painel pinta ~150 ms antes do que sem a chave, empatado ou melhor que o passe 1.
- A tela vazia entre o logotipo e o painel (66–114 ms no passe 1, até 188 ms) sumiu em todas as rodadas.

### Cache: nada limpa, o HTTP e o service worker funcionam, o cache de código do V8 não serve ao painel

- **Nada no app limpa cache.** Nenhum `clearCache`, `clearStorageData`, `clearCodeCaches` ou `setCodeCachePath` no shell (procurado em `apps/desktop`); a partição `persist:mawall` guarda tudo entre aberturas.
- **Cache HTTP**: sem service worker, 41 dos 43 scripts da abertura vêm do cache (0 byte). **Service worker** (o app de verdade): os 43 vêm dele, 0 byte pela rede, e o `theme-boot.js`/`registerSW.js` (que bloqueiam o HTML e são `no-cache` no servidor) também, por isso o painel carrega ~250 ms antes do que sem ele.
- **Cache de código do V8: não é usado pelo painel, e nenhuma chave do shell muda isso.** Rastro do Chromium (`v8.compile`/`v8.compileModule`, `consumedCacheSize`), 3 a 4 aberturas seguidas no mesmo perfil, para cada variante:

| variante | 1ª abertura | 2ª | 3ª e 4ª |
|---|---|---|---|
| padrão (sem service worker) | nenhum cache de módulo | grava 908 KB de cache de módulo | **0 de 43 scripts usam o cache** |
| `v8CacheOptions: 'bypassHeatCheck'` | grava 908 KB | 0 usados | 0 usados |
| `'bypassHeatCheckAndEagerCompile'` | grava 908 KB | 0 usados | 0 usados |
| com service worker (o app real) | — | 0 de 40 módulos | 0 de 40 módulos |
| com service worker e sem streaming (`--disable-features=ScriptStreaming`) | — | 0 de 40 módulos; compilação no fio principal **127 ms contra 56 ms** | — |

  A reprodução mínima (`lisura-raw/repro-cache`, servidor em 127.0.0.1, Electron puro) isolou a causa: no Chromium 152 do Electron 44, **um script clássico** reaproveita o cache na 3ª carga ("script has code-cache available (background)", 59 KB), mas **um módulo ES carregado em streaming nunca o reaproveita** (com ou sem `modulepreload`); com o streaming desligado, o módulo reaproveita (118 KB). O painel é todo módulo (Vite) e, no app real, os scripts vêm do service worker, onde nem assim o cache de módulo aparece. Conclusão: o shell fica no padrão (streaming ligado, `v8CacheOptions` padrão). A cada abertura o painel compila ~1,2 MB de JavaScript de novo (~56 ms no fio principal e ~60 ms em segundo plano nesta máquina em 2 núcleos).
- **Achado da bancada, que vale para quem medir depois**: com o perfil na pasta de rascunho (caminho longo), o `CacheStorage` do Chromium passa de 260 caracteres no Windows e falha ("Unexpected internal error"), e o service worker do painel nunca instala. As aberturas do passe 1 foram medidas assim (app sem service worker); nesta bancada o perfil fica em `%TEMP%\mwl` (curto). Num Mac ou num Windows instalado normal o caminho é curto e o service worker instala.

### Custos de abertura que não são do shell (medidos para o painel)

- **Instalar o service worker depois de cada publicação**: ~95 s para pré-carregar 499 arquivos (8,3 MB), com o app em ~56–60% de um núcleo no período (a tela de entrada parada já gasta ~38%). O Chromium ainda gera cache de código "clássico" para cada script no `CacheStorage`, que os módulos não usam (acima).
- **Rede antes do primeiro quadro**: o `index.html` (`no-store`) leva ~240 ms de resposta do servidor daqui (TLS ~40 ms); sem o service worker controlando, o `theme-boot.js` e o `registerSW.js` (`no-cache`, no `<head>`, bloqueiam o HTML) pedem mais uma ida e volta. O service worker não usa `navigationPreload`: a navegação espera ele iniciar antes de pedir o HTML (com 2 núcleos, a resposta chegava ~0,9 s depois do lançamento).
- **Trocar de tela pela primeira vez na sessão** (`lisura-raw/repro-rotas`, painel construído com as fixtures do gate e o service worker de verdade, 2 núcleos, mediana de 4): Pedidos 191 ms, Salão 180, Cozinha 97, Caixa 104, Cardápio 107, Estoque 86, Reservas 88; voltar a Pedidos 35 ms e ao Salão 86 ms. Desligar o streaming não mudou nada (223, 179, 103, 93, 110, 98, 98; 37, 73). Num Intel a primeira visita fica 2–3x mais lenta.
- **A tela de abertura animada** custa ~46–49% de um núcleo a 180 Hz nesta máquina (GPU ~28% + página ~17%) contra ~0% parada (`lisura-raw/abertura-custo`): as animações infinitas (`breathe` e `draw`, em elementos de SVG, sem composição) redesenham a página a cada quadro. Elas só começam 420 ms depois de a abertura carregar; numa abertura normal quase não se sobrepõem ao painel. Numa rede lenta ou com o servidor fora, giram até o painel ou a página indisponível chegar. Fica como está (é o desenho aprovado).

## Janela ao vivo: redimensionar e mover

`lisura-raw/app/harness.cjs`, cenário `redimensionar`: painel construído desta árvore (`dist-after`, o mesmo do integrador) com as fixtures do gate, servido na origem oficial só dentro da sessão de teste; janela 1440×900 → 1100 → 1440 por `setBounds` (64 passos em ~2 s, 3 rodadas), CPU do painel 4x mais lenta (CDP). No painel: `requestAnimationFrame` (intervalo entre quadros), `long-animation-frame` com atribuição de script, eventos `resize`. No shell: eventos `resize`, `setBounds` por view, `setVisible`, tempo do processo principal por evento. Mediana das 3 rodadas.

Os passos saíram a cada ~31 ms (no Windows o `setBounds` da janela é síncrono), ~32 eventos/s; o macOS manda até 60/s no arrasto.

| tela | variante | quadros/s | intervalo p50 / p95 (ms) | quadros > 33 ms | long-animation-frame total / maior (ms) | `setBounds` painel / barra | `setVisible` | ms do principal por evento |
|---|---|---|---|---|---|---|---|---|
| Pedidos | HEAD, Mac emulado | 37 | 11,1 / 105,6 | 18 | 1071 / 132 | 64 / 64 | 64 | 1,45 |
| Pedidos | passe 1, Mac emulado | 34 | 11,1 / 116,6 | 18 | 1124 / 138 | 64 / 64 | 0 | 1,38 |
| Pedidos | **passe 2, Mac emulado** | 41 | 5,7 / 94,5 | 15 | 1016 / 120 | 64 / 64 | 0 | 1,21 |
| Pedidos | HEAD, Windows | 30 | 11,1 / 133,3 | 20 | 1294 / 171 | 64 / 64 | 64 | 1,48 |
| Pedidos | passe 2, Windows | 39 | 5,6 / 105,7 | 15 | 1038 / 138 | 64 / 64 | 0 | 1,39 |
| Salão | HEAD, Mac emulado | 21 | 38,8 / 127,8 | 22 | 1247 / 124 | 64 / 64 | 64 | 1,33 |
| Salão | passe 1, Mac emulado | 17 | 49,8 / 138,9 | 22 | 1532 / 147 | 65 / 65 | 0 | 1,42 |
| Salão | **passe 2, Mac emulado** | 21 | 39,0 / 127,6 | 25 | 1356 / 132 | 65 / 65 | 0 | 1,34 |
| Salão | HEAD, Windows | 19 | 39,1 / 138,9 | 23 | 1265 / 152 | 64 / 64 | 64 | 1,42 |
| Salão | passe 2, Windows | 20 | 38,9 / 155,5 | 24 | 1277 / 147 | 65 / 65 | 0 | 1,50 |

Com a CPU normal desta máquina, Pedidos redimensiona a 162 quadros/s (p95 5,8 ms, nenhum quadro acima de 33 ms).

Leitura:

- **O shell já faz o mínimo.** Um `setBounds` por view por evento, nenhum `setVisible` (eram 64 por rodada antes do passe 1), nenhum envio à barra, ~1,4 ms do processo principal por evento, tamanho final certo em todas as rodadas. Antes/passe 1/passe 2 e Windows/Mac emulado ficam no mesmo lugar (as diferenças estão dentro do ruído): quem limita é o painel.
- **Onde o painel gasta** (rastro de uma rodada em Pedidos, CPU normal, `lisura-raw/trace-selftime.mjs`): 1026 ms de fio principal ocupado, com `Document::recalcStyle` **321 ms**, layout 110 ms, pré-pintura 61 ms, pintura 44 ms e formatação de texto 41 ms; 592 atualizações de estilo e 192 layouts para 66 redimensionamentos. Quase nada é JavaScript (93 ms de React no Salão, 0 em Pedidos, pela atribuição do `long-animation-frame`). O recálculo de estilo a cada tamanho vem das unidades que dependem da janela: o CSS do painel tem 187 usos de `vw`, 131 de `dvh`, 51 de `vh`, 58 `@container` e 23 `cqi`. Nesta máquina são ~5 ms por redimensionamento; num Intel em 2x, ~15–25 ms, o que derruba o redimensionamento ao vivo para ~30–40 quadros/s.
- **Mover a janela**: o shell só agenda o salvamento da posição (500 ms de espera); no macOS quem move a janela é o WindowServer, sem desenhar a página de novo. O que pesa ao mover é o que o painel desenha parado (animações, `backdrop-filter`), medido pelo agente do painel.
- **Não mudei o redimensionamento ao vivo do Mac além do passe 1.** A alternativa que tiraria trabalho do painel durante o arrasto (atualizar o painel menos vezes que a janela, com uma faixa da cor do fundo na borda até ele alcançar) muda o que se vê durante o arrasto e só pode ser julgada num Mac de verdade.

## Memória depois de 10 minutos

`lisura-raw/app/harness.cjs`, cenário `memoria`: painel com as fixtures e o service worker instalado, Mac emulado, 10 min alternando Pedidos e Salão a cada minuto, janela visível; depois 60 s com a janela fechada (Dock). As duas variantes rodaram juntas (a memória privada não depende disso; o "working set" do Windows conta páginas divididas e varia entre execuções).

| processo | HEAD, 10 min (privada / working set, MB) | passe 2, 10 min |
|---|---|---|
| principal | 79,5 / 153 | 77,5 / 175 |
| GPU | 112,5 / 166 | 116,3 / 205 |
| rede | 12,5 / 83 | 12,5 / 125 |
| painel | 86,1 / 181 | 87,0 / 196 |
| barra | 28,3 / 112 | 29,3 / 137 |
| serviço de áudio (alarme de pedidos do painel) | 10,3 / 120 | 10,3 / 123 |
| **total** | **329 / 815** (6 processos, 2 páginas) | **333 / 963** (6 processos, 2 páginas) |

| | HEAD | passe 2 |
|---|---|---|
| V8 do painel (usado / reservado) | 9 / 11 MB | 9 / 12 MB |
| janela visível parada em Pedidos, 20 s | 38,7% de um núcleo (GPU 30,5, painel 8,2) | 39,7% (GPU 31,5, painel 8,2) |
| janela fechada (Dock) há 60 s, 20 s | 39,2% (GPU 31,5, painel 7,6) | **0,9%** (GPU 0,1, painel 0,8) |
| service worker logo depois de abrir (produção) | processo próprio (122 MB working set, 31,5 MB privados) até ficar ocioso | dentro do processo do painel (`getAllRunning`: mesmo processo) |
| abrir Dispositivos (uma medida de cada) | processo novo, 391 ms | processo da barra, 219 ms |

Leitura:

- **Nada sobrando**: além do principal, GPU e rede, só o painel, a barra e o serviço de áudio (o painel prepara o som do alarme de pedidos na tela ociosa; 10 MB privados). A abertura é fechada com o processo destruído, o DevTools nunca abre, nenhum processo de reserva apareceu em 10 min e Dispositivos e as janelas do painel são destruídos ao fechar. A memória privada não cresce em 10 min de troca de telas (HEAD 428 → 329 MB, passe 2 425 → 333 MB: a GPU devolve memória depois da primeira troca).
- **O service worker** é o único processo que dava para tirar: no app instalado, a navegação passa pelo service worker, que o Chromium inicia antes de existir o processo do painel e põe num processo à parte (medido na produção: service worker no processo 4, painel no 7). Com o painel logado consultando o servidor, cada pedido do painel acorda o service worker, que no Chromium só para depois de ~30 s ocioso; por essa regra, o processo à parte tende a viver o expediente inteiro (sem login na produção não dá para medir isso aqui; está na lista do Mac). Com um processo por site ele nasce no processo do painel. Na bancada local o service worker não atende a navegação (a bancada a responde antes dele), por isso as duas variantes da tabela de 10 min têm os mesmos 6 processos.
- **Parado e visível em Pedidos** o app gasta ~39% de um núcleo nesta máquina (180 Hz), 31% na GPU: o painel redesenha algo continuamente (recado ao painel; com a janela no Dock isso para no Mac).
- O Windows conta no "working set" páginas divididas entre processos e entre as duas execuções simultâneas; a comparação vale pela memória privada.

## Windows

- **Código**: as três mudanças estão atrás de `MAC` (`process.platform === 'darwin'`). No Windows, `start()` faz exatamente o que o HEAD fazia (pedido do painel, barra e abertura, espera as duas ou 1,5 s, mostra a janela), a abertura sai no `did-finish-load` sem script no painel e `chromiumSwitchesFor('win32', …)` é vazio. Os testes travam isso: mesma ordem de pedidos e a mesma espera de 1,5 s, nenhuma chave, nenhum script no painel.
- **Medido** (Electron real como Windows, 2 núcleos, produção, 5 de cada): HEAD e passe 2 mostram a janela só depois da barra **e** da abertura (791 e 905 ms: a regra é a mesma, a diferença é ruído da máquina, que estava em 60–74% de carga com o agente do painel medindo), tiram a abertura ~6 ms depois do `did-finish-load` (tela vazia 103 e 105 ms, como sempre), deixam barra e abertura em processos separados e pintam o painel em 1290 e 1274 ms. O redimensionamento do Windows ficou igual (tabela acima).

## Recados para o painel (`apps/web`)

- **Redimensionar**: o recálculo de estilo a cada tamanho (321 ms em 66 redimensionamentos, acima) vem das unidades da janela (`vw`, `dvh`, `vh`) e das consultas de contêiner (`@container`, `cqi`) no CSS sempre montado. Trocar por `%`/`fr`/`min()` onde o contêiner já tem o tamanho certo, ou restringir a quem precisa, é o que deixa o redimensionamento ao vivo do Mac Intel perto de 60 quadros/s.
- **Primeira visita de cada tela** (86–191 ms aqui, 2–3x num Intel): o cache de código do V8 não ajuda módulos ES no Chromium 152 (medido); o que reduz é carregar e compilar menos na primeira visita.
- **Service worker**: ~95 s e ~20% de um núcleo para pré-carregar 499 arquivos depois de cada publicação, e o cache de código que o Chromium gera para eles não serve a módulos. Pré-carregar só a abertura e as telas de operação, e ligar `navigationPreload` (a navegação deixa de esperar o service worker iniciar), encurtam a abertura e o calor depois de cada publicação.
- **`theme-boot.js` e `registerSW.js`** são `no-cache` e bloqueiam o HTML no `<head>`: sem o service worker controlando (primeira abertura, perfil novo), custam uma ida e volta ao servidor (~240 ms daqui) antes de o painel começar.

## O que ainda precisa do Mac de verdade

- **A janela na hora**: que não há clarão branco (tema claro e escuro) e que o atraso do primeiro quadro do painel (o preço medido aqui com a GPU do Windows) é o mesmo ou menor no Mac, onde quem compõe a janela é o WindowServer.
- **Um processo por site**: no Monitor de Atividade, um "MaWall Helper (Renderer)" a menos com o painel aberto e logado; a barra, a abertura, Dispositivos e o service worker funcionando como antes; e, com o painel logado e consultando, que o service worker fica no processo do painel o dia todo (aqui, na produção sem login, ele rodava num processo à parte até ficar ocioso e sair após ~60 s; com a chave, no processo do painel).
- **Redimensionar ao vivo** com trackpad e mouse num Intel (quadros por segundo e se o arrasto da borda trava junto com o painel); só então decidir se vale atualizar o painel menos vezes que a janela durante o arrasto.
- **Memória e calor** com o Diagnóstico de desempenho do passe 1 (menu MaWall), num Mac Intel de 8 GB, depois de um turno.

## Arquivos

- `lisura-raw/app/harness.cjs` (bancada: aberturas, redimensionamento, memória), `run.sh`, `launch.ps1` (afinidade e instante do lançamento), `abertura-abc.sh`, `streaming-ab.sh`, `resize-batch.sh`, `cc-check.sh`, resumos `summarize-abertura.mjs`, `summarize-resize.mjs`, `summarize-memoria.mjs`, leitores de rastro `trace-v8.mjs`, `trace-compile.mjs`, `trace-selftime.mjs`.
- `lisura-raw/out/`: um JSON por execução (`fin-*`, `bed-*`, `abd-*`, `abc-*`, `ab1-*` aberturas; `rz-*` redimensionamento; `mem-*` memória; `swprod-*`, `swp-*` service worker; `sab-*`, `cc*-*`, `smoke-*` cache) e `rastros-resumo.json`, o resumo dos 21 rastros do Chromium que sustentam as tabelas de cache e de redimensionamento (`resumir-rastros.mjs`; os rastros brutos, 556 MB, ficaram fora do repositório, na pasta de rascunho da sessão).
- `lisura-raw/repro-cache/` (cache de código do V8 em módulo, clássico, `modulepreload` e sem streaming), `lisura-raw/repro-rotas/` (troca de tela com o service worker), `lisura-raw/abertura-custo/` (custo da tela de abertura).
