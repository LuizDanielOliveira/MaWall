# MaWall Desktop no Mac Intel: o shell (04/10/2026)

Relato do dono: no Mac com chip Intel (app x64) o MaWall está "meio travado": demora para abrir, o painel responde devagar, mover e redimensionar a janela engasga e o Mac inteiro esquenta. Este documento cobre só o **shell** (`restaurant-os/apps/desktop`, Electron 44.4.4). O painel em si (`apps/web`) tem a própria medição nesta pasta.

**Não há Mac aqui.** Tudo foi medido no Electron 44.4.4 real, no Windows 11 desta máquina (Ryzen 7 5700G, 16 núcleos lógicos, GPU NVIDIA, monitor de 180 Hz, escala 1x), carregando o `main.cjs` de verdade. A bancada (`shell-raw/bancada/harness.cjs`) emula o Mac **só dentro do `main.cjs`** (`process.platform = 'darwin'`): todo o caminho de código do Mac roda, mas o Chromium por baixo é o do Windows. Os números absolutos não são os de um MacBook Intel; o antes/depois e o que o Chromium faz com a página escondida, sim. O que só um Mac responde está no fim.

## Resposta curta

- **O shell parado não gasta**: servidor fora do ar (só barra e página indisponível), 0,2–0,3% de um núcleo, visível ou escondido. O gasto parado é do **painel**: a tela de entrada redesenha a cada quadro (animação infinita em JavaScript sobre imagem com `filter`, `mix-blend-mode` e `backdrop-filter`), ~40–48% de um núcleo somando GPU e painel, sem nenhuma animação CSS que `document.getAnimations()` enxergue.
- **O Mac esquentava com o MaWall fechado no Dock**: o painel tinha `backgroundThrottling: false`, então a janela escondida seguia desenhando 180 quadros/s e consultando o servidor, e gastava o mesmo que visível (40% contra 48%). **Agora, no Mac, a janela escondida ou minimizada gasta 0,2%** e o painel pausa as consultas, exceto quando a impressão automática de Pedidos está ligada, que continua como antes. Windows sem mudança.
- **Redimensionar**: não havia tempestade de IPC (o estado da barra não era enviado nenhuma vez). Eram 2 `setBounds` e 1 `setVisible` por evento; no Mac agora 1,3 `setBounds` e nenhum `setVisible` por evento (no máximo um layout por quadro, o primeiro sem atraso).
- **Abertura**: a janela já aparecia em ~280 ms e a abertura já era destruída logo depois do painel; o que pesa é a rede e o JavaScript do painel. A medição pegou uma regressão minha (a pausa do painel valendo desde o início deixava a primeira carga 1,7 s mais lenta) e ela foi corrigida antes de qualquer entrega: a regra só passa a valer depois da primeira carga.
- **Para ter o número do Mac do dono**: novo **Diagnóstico de desempenho** no menu MaWall (mede 5 s e copia um texto para colar) e aviso único quando o app Intel roda num Mac com chip Apple (Rosetta).

## Hipóteses: o que a medição confirmou e o que derrubou

| hipótese | resultado |
|---|---|
| Trabalho contínuo com o app parado | **Confirmada no painel, não no shell.** Produção, tela de entrada, janela visível: GPU 25% + painel 17% de um núcleo (`shell-raw/rodada1-producao/before-win32.json`); `getAnimations()` = 0, porque a animação é do framer-motion (`repeat: Infinity`, 24 s) em JavaScript. As páginas locais não têm animação infinita (só a abertura enquanto aparece) nem temporizador; o processo principal não tem `setInterval`. Linha de base do shell: 0,3%. |
| `backgroundThrottling: false` faz o painel escondido seguir trabalhando | **Confirmada.** Janela fechada: página `visible`, 180 quadros/s, 60 consultas por minuto, 40% de um núcleo (contra 48% visível). A documentação do Electron diz o mesmo: "frames will be drawn and swapped for the whole window". **Corrigido no Mac.** |
| A abertura escondida continua viva/animando | **Derrubada.** A view da abertura é fechada (`webContents.close()`, processo destruído) 5–8 ms depois do `did-finish-load` do painel. |
| Tempestade de IPC/`setBounds` ao redimensionar | **Derrubada em parte.** Zero envios de estado da barra durante o redimensionamento (`updateChrome` já só enviava mudança). Havia `setVisible` repetido em todo evento e, no Mac, nenhum limite por quadro. |
| Trabalho síncrono na abertura | **Pequeno.** Do `ready` à janela: ~150 ms; a janela espera as páginas locais. Leituras síncronas: `window-state.json` e `devices-v1.json`, as duas necessárias para a janela e a barra. |
| JS inicial pesado do painel | Fora do shell (medição do painel). A carga fria do painel leva ~1,0–1,3 s nesta máquina e rede. |

## Como foi medido

- **Painel de teste** (rodadas 3 e 4): a bancada serve, na mesma origem `https://restaurant-os.up.railway.app` e só dentro do Electron dela (`protocol.handle('https')`), uma página fixa com o custo da tela de entrada do painel (imagem cheia com `filter`, véu, cor com `mix-blend-mode`, cartão com `backdrop-filter`, transformação em JavaScript a cada quadro) e uma consulta por segundo que respeita a página oculta, como o react-query do painel (`refetchIntervalInBackground: false`). Nenhuma requisição foi à produção nessas rodadas. A abertura fria (cenário `startup`) carrega a produção de verdade, só leitura, sem login.
- **CPU**: `app.getAppMetrics()`, diferença do `cumulativeCPUUsage` em 60 s, em "% de um núcleo" (o `percentCPUUsage` do Electron 44 vem dividido pelos 16 núcleos). **Quadros/s**: `requestAnimationFrame` contado por 3 s. **Consultas**: pedidos de `/__poll` atendidos pela bancada.
- **Ambiente**: Electron abaixo da prioridade normal; janela sempre na frente durante a medição; cálculo de oclusão nativa do Windows desligado na bancada (`--disable-features=CalculateNativeWinOcclusion`), igual para antes e depois. Sem isso, duas rodadas saíram inválidas: a janela aberta por trás de outra (ou com o monitor apagado) virava "oculta" e algo de fora a minimizava no meio. A rodada 1 (painel da produção) ficou só como apoio, porque o painel trocou de rota sozinho numa execução.
- **Trava do navegador**: o agente do painel a segurou por mais de uma hora; as rodadas 1, 2 e 4 rodaram sem ela (o Electron não é o painel do navegador nem o Docker), a 3 com ela.

## Resultados (rodadas 3 e 4; JSON em `shell-raw/medicoes/`)

### CPU por processo, média em 60 s (% de um núcleo)

| execução | janela | Principal | GPU | Painel | Barra | Total |
|---|---|---|---|---|---|---|
| Windows, antes | visível | 0,2 | 29,9 | 10,7 | 0 | 40,9 |
| Windows, antes | escondida | 0,2 | 33,7 | 12,1 | 0 | 46,0 |
| Windows, depois | visível | 0,2 | 32,9 | 12,4 | 0 | 45,6 |
| Windows, depois | escondida | 0,2 | 28,2 | 11,3 | 0 | 39,6 |
| Mac emulado, antes | visível | 0,2 | 35,0 | 12,9 | 0 | 48,1 |
| Mac emulado, antes | escondida | 0,2 | 28,5 | 11,3 | 0 | 40,0 |
| Mac emulado, depois | visível | 0,2 | 32,6 | 12,3 | 0 | 45,1 |
| **Mac emulado, depois** | **escondida** | **0,1** | **0,1** | **0** | **0** | **0,2** |

Linha de base do shell (servidor fora do ar, página indisponível no lugar do painel, 30 s): 0,3% visível e 0,2% escondida, antes e depois.

### O painel com a janela fora da frente

| execução | visível | fechada (bandeja/Dock) | minimizada | fechada, impressão automática ligada em Pedidos | fechada, desligada |
|---|---|---|---|---|---|
| Windows, antes | visible, 180/s, 60 consultas/min | visible, 180/s, 60/min | visible, 1/s | visible, 180/s | visible, 180/s |
| Windows, depois | igual | igual | igual | igual | igual |
| Mac emulado, antes | visible, 180/s, 60/min | visible, 180/s, 60/min | visible, 1/s | visible, 180/s | visible, 180/s |
| **Mac emulado, depois** | visible, 180/s, 60/min | **hidden, 0/s, 0 consultas** | **hidden, 0/s, 0** | **visible, 180/s, consultando** | **hidden, 0/s, 0** |

`getBackgroundThrottling()` no Mac emulado, depois: `true` depois de abrir, `false` com `/app/orders` e o interruptor ligado, `true` de novo ao desligar, tudo pelo caminho real (argumento do renderer → preload em sandbox → IPC → processo principal).

### Redimensionamento (3 s, a janela muda de tamanho a cada 8 ms)

| execução | eventos `resize` | `setBounds` nas views | por evento | `setVisible` | estado da barra (IPC) | CPU do principal |
|---|---|---|---|---|---|---|
| Windows, antes | 191 | 382 | 2 | 191 | 0 | 26,0% |
| Windows, depois | 192 | 382 | 2 | 0 | 0 | 25,7% |
| Mac emulado, antes | 190 | 380 | 2 | 190 | 0 | 27,8% |
| Mac emulado, depois | 191 | 255 | 1,3 | 0 | 0 | 25,5% |

No Windows a barra muda de largura a cada evento, então os `setBounds` são os mesmos; some só o `setVisible` repetido. A CPU do processo principal varia dentro do ruído; o ganho do Mac é o painel redimensionar menos vezes por quadro, o que pesa num Intel com o painel inteiro para refazer.

### Abertura fria contra a produção (mediana de 4, ms desde o início do processo)

| variante | janela aparece | painel `did-finish-load` | recarga com a janela na frente |
|---|---|---|---|
| Mac emulado, antes | 279 | 1076 | 609 |
| Mac emulado, depois | 286 | 999 | 613 |
| Windows, antes | 287 | 1240 | 612 |
| Windows, depois | 279 | 1256 | 613 |

A diferença de abertura no Mac (−77 ms, conexão adiantada) está perto do ruído da rede; a janela já aparecia junto com a barra nesta máquina, então mostrá-la sem esperar a abertura muda pouco aqui e ajuda onde a abertura demora mais que a barra.

**A regressão que a medição pegou** (`shell-raw/regressao-abertura/`): com a pausa do painel valendo desde a criação da view, a primeira carga do painel no Mac emulado subiu para **2809 ms** (contra 1108 ms antes). Variantes: sem `preconnect` 2934/2807, sem o argumento do preload 2772/2734, sem a chave de GPU 2742/2741, com `backgroundThrottling: false` mas a regra ativa desde a primeira navegação 2824/2739, **sem a regra 1002/1042**. Causa: a página carrega enquanto a janela ainda está escondida (ela aparece com a barra) e, com a redução ligada, o Chromium a trata como fundo. Correção: o painel nasce como no Windows e a regra passa a valer no primeiro `did-finish-load` (painel ou página indisponível). Medido de novo: 999 ms, e o escondido continua em 0,2%.

### Diagnóstico de desempenho, texto real (Mac emulado no Windows)

```
MaWall — diagnóstico de desempenho
Gerado em: 2026-10-04T09:27:54.144Z
App: MaWall 0.0.0 para Mac · Electron 44.4.4 · Chromium 152.0.7977.130
Sistema: macOS 10.0.26200 · app x64 · Rosetta: não · na bateria: não · temperatura: unknown
Computador: modelo desconhecido · AMD Ryzen 7 5700G with Radeon Graphics · 16 núcleos lógicos · memória 15.4 GB
Tela: 1920×1080 · escala 1x · 180 Hz
Janela: 1424×835 · visível: sim · em foco: sim · tela cheia: não · zoom 100%
Painel: / · visível · 180 quadros/s entregues em 3 s · animações rodando: 0 (infinitas: 0) de 0
Painel ocupado em 3 s: 0 tarefas longas (0 ms) · 0 quadros lentos (pior: 0 ms)
Painel com a janela escondida: pausado pelo Chromium (impressão automática de Pedidos desligada)
GPU (recursos): 2d_canvas=enabled; direct_rendering_display_compositor=disabled_off_ok; gpu_compositing=enabled; ...
GPU (placas): 10de:2207, 1414:008c
GPU (detalhes): amdSwitchable=false; optimus=false; skiaBackendType=None; passthroughCmdDecoder=false; targetCpuBits=64
Processos (CPU média em 5 s, 100% = um núcleo inteiro · memória):
  GPU: 38.3% · 158 MB
  Painel (Tab): 14.1% · 120 MB
  Principal (Browser): 0.8% · 147 MB
  Utility network.mojom.NetworkService: 0% · 86 MB
  Barra (Tab): 0% · 116 MB
Total: 53.2% · 627 MB
```

Num Mac, "Sistema" traz a versão do macOS, "Computador" o modelo (`MacBookPro15,2` vira `MacBookPro15.2`), "temperatura" o estado térmico do macOS e "GPU (placas)" qual está ativa. Coleta: ~5,1 s. Aviso: "Diagnóstico copiado." / "Cole o texto na conversa com o suporte do MaWall.". "Quadros/s entregues" é o ritmo que o painel consegue manter (a própria medição pede um quadro por vez); abaixo do Hz da tela, o painel está engasgando.

## O que mudou no shell

Todo desvio do Mac fica atrás de `MAC` (`process.platform === 'darwin'`). No Windows o painel continua com `backgroundThrottling: false` o tempo todo, cada `resize` continua aplicado na hora e a janela continua esperando a barra **e** a abertura. Efeitos no Windows: `setBounds`/`setVisible` com o mesmo valor atual não são mais pedidos ao Chromium (mesmo resultado), o item "Diagnóstico de desempenho" no menu MaWall ⌄ e o campo `rosettaNoticeShown` em `window-state.json` (arquivo antigo lê `false`).

1. **Custo parado do shell**: nada a cortar (medido acima); a abertura já era destruída, não escondida.
2. **Janela escondida no Mac** (`src/main.cjs` `applyPanelBackgroundPolicy`, `src/perf.cjs` `panelKeepsRunning`, `src/preload.cjs`, `src/ipc.cjs`). Depois da primeira carga, o painel passa a ter a redução de segundo plano do Chromium; ela sai só enquanto a impressão automática pode acontecer: URL `/app/orders` **e** o interruptor do aparelho (`localStorage['mawall.orders.channel-auto-print'] === '1'`, chave que o contrato do painel já trava; `test/perf.test.cjs` confere a chave e a rota nos arquivos do painel). O processo principal pede o aviso ao preload pelo argumento `--mawall-report=auto-print` (`webPreferences.additionalArguments`, só no Mac); o preload manda um booleano no início e a cada mudança (`change` em captura e `storage`) por `mawall:panel:auto-print`, aceito só do painel oficial no frame principal. Cada navegação do frame principal decide de novo, menos a página indisponível (estática, 0,2% medido), que mantém o estado: assim a impressão automática ligada com a janela no Dock volta a consultar depois de uma queda de rede, sem esperar alguém trazer a janela. A decisão acontece com a janela na frente, porque o Electron 44 não devolve a visibilidade a uma página já oculta (`shell-raw/throttle-probe/`: tirar a redução de uma página `hidden` volta a desenhar, mas ela continua `hidden` e a consulta do painel, parada).
3. **Redimensionar** (`setViewBounds`, `createFrameCoalescer`): nos dois sistemas, `setBounds` só quando o retângulo muda e `setVisible` da barra só quando muda. No Mac, no máximo um layout a cada 16 ms: o primeiro `resize` vale na hora, os do meio do quadro viram um só no fim, e um `resize` com o quadro já vencido roda na hora e cancela o pendente (nada depende do temporizador disparar durante o redimensionamento ao vivo). O estado da barra já só ia quando mudava; o salvamento da janela segue com espera de 500 ms.
4. **Abertura no Mac**: `session.preconnect({ url: APP_URL, numSockets: 1 })` como primeira coisa do `start()` (DNS, TCP e TLS em paralelo com menus, arquivos locais e as três views) e a janela aparece quando a **barra** está pronta, sem esperar a abertura (mesmo fundo; ela chega em seguida).
5. **Só no Mac Intel** (`chromiumSwitchesFor('darwin', 'x64')`): `--force_low_power_gpu`, documentada pelo Electron ("Force using integrated GPU when there are multiple GPUs available"). Muda só a placa escolhida nos MacBook Pro 15"/16" com Radeon; a aceleração por GPU continua ligada. O `Info.plist` do Electron já declara `NSSupportsAutomaticGraphicsSwitching = true`. O mapa (Mapbox GL 3.9) não pede `powerPreference` e o estúdio do salão pede `low-power`: a chave é proteção, não correção medida.
6. **Diagnóstico de desempenho** (`src/diagnostics.cjs`; menu MaWall ⌄ nos dois sistemas e menu do aplicativo no Mac): ~5 s de `app.getAppMetrics` (processos rotulados), `app.getGPUFeatureStatus()`, `app.getGPUInfo('basic')`, `process.arch`, `app.runningUnderARM64Translation`, versão do sistema, tela (tamanho, escala, Hz), bateria e estado térmico do macOS, janela e, no painel, num mundo isolado: quadros/s em 3 s, `document.getAnimations()` (rodando e infinitas), tarefas longas e quadros lentos (`long-animation-frame`). Do endereço do painel sai só a seção. Um segundo clique durante a medição espera a primeira.
7. **Rosetta**: app x64 num Mac com chip Apple → depois que o painel abre, uma vez, "Este Mac tem chip Apple: baixe a versão para chip Apple" com [Agora não] [Baixar versão para chip Apple] → `https://www.mawall.com.br/baixar#mac`. O "já avisado" é gravado antes da pergunta.

Testes: `node --test test/*.test.cjs` em `apps/desktop`, **140 de 140** (eram 116). Novos `test/perf.test.cjs` e `test/diagnostics.test.cjs`; casos novos em `main` (Windows sem nenhum ajuste do Mac e com cada `resize` na hora; regra de pausa; nada antes da primeira carga; um layout por quadro; janela com a barra; chave só no Intel; Rosetta uma vez; diagnóstico sem dado pessoal), `preload`, `security`, `mac` e `window-state`.

## Recados para o painel (`apps/web`)

- A tela de entrada (`auth/LoginPage.tsx`, `motion.img` com `repeat: Infinity`, 24 s) redesenha a ilustração inteira a cada quadro, com `filter`, `mix-blend-mode` e um `backdrop-filter` por cima: ~17% de um núcleo no painel e ~25% na GPU nesta máquina, parado. Num Intel com tela Retina (2x, GPU integrada) é o tipo de coisa que esquenta. Não aparece em `getAnimations()`.
- O painel escondido no Mac agora fica `hidden`: tudo que deve continuar escondido precisa ser o que a impressão automática já faz (tela de Pedidos com o interruptor). Se surgir outro trabalho que precise rodar com a janela no Dock, ele precisa entrar em `panelKeepsRunning` (`apps/desktop/src/perf.cjs`).

## O que ainda precisa do Mac de verdade

- **Os números do Mac Intel do dono**: com a versão nova, abrir o painel na tela de uso normal, esperar 1 minuto, MaWall ⌄ → Diagnóstico de desempenho e colar o texto. Repetir com a janela fechada no Dock (menu MaWall da barra de menus) para ver o 0%. Se vier "Rosetta: sim", o problema principal é a versão errada.
- A pausa do painel escondido no macOS (fechar no Dock, minimizar, ⌘H, outra janela por cima, outro espaço: a oclusão do macOS é outra) e a impressão automática de Pedidos seguindo com a janela no Dock.
- Se o App Nap do macOS atrasa a consulta da impressão automática com a janela escondida (não muda nesta versão; conferir antes de liberar a impressão nativa no Mac).
- O redimensionamento ao vivo com trackpad e mouse, e a placa ativa num MacBook Pro com duas (Monitor de Atividade → Energia → "Requer GPU de alto desempenho").
- O aviso do Rosetta num Mac com chip Apple abrindo o zip x64.

## Arquivos

- `shell-raw/medicoes/`: `final-sanity.json` e `final-offline.json` (o código final, de ponta a ponta, execução curta), as quatro execuções completas (antes/depois × Windows/Mac emulado), linha de base sem servidor, 16 aberturas frias, o diagnóstico final, `summary.md` e `summary.json`.
- `shell-raw/throttle-probe/`: o comportamento do `setBackgroundThrottling` do Electron 44 com a janela escondida e minimizada (`probe.cjs`).
- `shell-raw/regressao-abertura/`: as aberturas com a regra valendo desde o início e as variantes que isolaram a causa.
- `shell-raw/rodada1-producao/`: a primeira rodada, com o painel da produção (apoio; uma execução teve a janela ocluída e outra mudou de rota sozinha).
- `shell-raw/bancada/`: `harness.cjs`, o painel de teste, os scripts de execução e o resumo.
