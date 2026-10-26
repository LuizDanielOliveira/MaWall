# MaWall Desktop para Windows e Mac

Primeiro cliente instalável **online**, em piloto. Reaproveita o MaWall de produção em uma janela própria, com perfil de sessão separado do navegador e impressão ESC/POS pelo spooler do Windows (no Mac, pela fila do CUPS; veja [Mac](#mac)).

<!-- distribution-version:start -->
Versão do código desktop: **0.1.0-beta.9** (derivada de `package.json`). Isto não informa a versão publicada.

| Plataforma | Artefato esperado | Operação |
| --- | --- | --- |
| Windows x64 | `MaWall-0.1.0-beta.9-windows-x64-setup.exe` | Cliente online; ESC/POS Windows |
| Mac Intel | `MaWall-0.1.0-beta.9-macos-x64.zip` | Cliente online; CUPS local em piloto |
| Mac Apple Silicon | `MaWall-0.1.0-beta.9-macos-arm64.zip` | Cliente online; CUPS local em piloto |
| iOS / Android | PWA do build web, identificada por `version.json` | Sem instalador Electron nem ponte de impressão desktop |

Confira `pnpm distribution:inventory` para comparar os manifestos/artefatos **locais**; a publicação e os aparelhos exigem recibos próprios. Atualize este bloco com `pnpm distribution:readme`.
<!-- distribution-version:end -->

O [protocolo de distribuição e homologação](DISTRIBUTION.md) separa build, hash, assinatura, instalação, atualização, rollback, impressão e rede/offline. Os comandos locais não publicam nem ativam atualização automática.

## Escopo do piloto

- Windows x64 e Mac (macOS 13 Ventura ou mais novo, chip Apple ou Intel), uma instância do aplicativo por usuário.
- Login e operação no backend existente, sem credenciais de provedor no instalador.
- Impressoras instaladas no Windows ou no Mac (fila do CUPS), escolhidas explicitamente por cozinha, bar e caixa.
- Configuração local de dispositivos, folha de teste e histórico limitado de tentativas, sem guardar conteúdo de recibos.
- Nenhuma repetição automática após timeout ou resultado incerto. Uma aceitação pelo spooler não comprova papel; a interface exige a confirmação do operador.
- Gaveta ligada à impressora de caixa: ação manual exclusiva na janela local Dispositivos, com confirmação a cada envio e comando ESC/POS fixo. A interface remota não pode enviar pulsos de gaveta. A ação física não registra venda, sangria ou retirada no caixa.
- Uma tentativa de recibo incerta bloqueia novos recibos para a mesma impressora até conferência explícita em Dispositivos, inclusive se o documento for gerado novamente com outro horário. Abertura manual de gaveta possui controle separado, sem repetição automática.

Esta versão não inclui operação integral offline, agente de impressão ativo com o aplicativo encerrado, TEF genérico ou atualização automática do executável. A interface ainda vem do servidor. A evolução planejada inclui interface empacotada, sincronização durável e atualizador assinado.

## Central de impressão (0.1.0-beta.9)

A central do painel exige o aplicativo Windows **0.1.0-beta.9 ou mais novo**. Ela recebe pedidos enviados por qualquer aparelho conectado à mesma filial e encaminha cada comanda para a impressora local de cozinha, bar ou caixa. O aparelho que registra o pedido não precisa estar pareado com a impressora. Mantenha a central aberta, conectada e com uma sessão autorizada.

O envio automático usa a capacidade aditiva `printing.printEscPosTo(base64, role, expectedPrinterName)`: o processo principal confere o destino reservado imediatamente antes de entrar na fila. Alterar a rota em outra janela não redireciona uma comanda já reservada. Aplicativos anteriores continuam oferecendo a prévia; a central pede atualização quando essa capacidade está ausente.

Ethernet e Wi-Fi funcionam por uma fila instalada no Windows; USB e Bluetooth também podem funcionar quando o driver/SO expõe uma fila RAW compatível com ESC/POS. A conexão Bluetooth, sozinha, não garante suporte ao modelo. Android/iOS enviam o pedido ao servidor e a central imprime: não há impressão Bluetooth direta universal no navegador. A ponte automática do Mac continua bloqueada até a validação física CUPS já exigida pelo piloto.

As reservas são persistidas no servidor por filial e unidade de produção. Uma resposta perdida não libera outro envio automático. A aceitação da fila é registrada como envio, não como prova de papel; conferência e reimpressão são ações explícitas do operador. A atualização do executável segue o [protocolo de distribuição](DISTRIBUTION.md); esta versão do código não comprova que o instalador já foi publicado.

## Janela do MaWall (0.1.0-beta.3)

- **Barra de título própria, quieta quando está tudo bem.** À esquerda fica o botão **MaWall ⌄**, que abre o menu (Dispositivos, recarregar, zoom, tela cheia, Sobre e Sair; também pelo **F10**), e o ícone de impressoras, que abre Dispositivos. O resto da barra serve para arrastar a janela. À direita ficam só os botões nativos do Windows (minimizar, maximizar com Snap Layouts, fechar), desenhados pelo sistema na cor do tema, com 150 px reservados para eles.
  - A barra não repete o que o painel já mostra. A conexão aparece nos sinais do próprio painel, na abertura e na tela indisponível (que tem o seu "Tentar novamente"). O nome da tela é o título do painel; a janela ainda o usa na barra de tarefas e no Alt+Tab.
  - Um aviso só aparece quando há exceção, sempre ao lado do ícone de impressoras:
    - impressão incerta, com borda âmbar e o lugar a conferir: "Cozinha: conferir impressão", "Gaveta: conferir abertura" ou "Conferir 3 impressões". A entrega à fila do Windows não confirma o papel; a barra de tarefas também mostra um selo âmbar;
    - nenhuma impressora configurada: o convite "Configurar impressoras", sem borda de estado;
    - zoom diferente de 100%: a porcentagem; um clique volta ao tamanho original.
  - Janela inativa: o texto neutro esmaece como no Windows; um aviso mantém a borda e continua legível.
- **Tema sincronizado com o painel**: o painel informa só escuro ou claro (`theme-color`); a barra, a abertura, a tela indisponível e Dispositivos usam uma paleta fixa copiada dos tokens do painel. Dispositivos mantém o tema do momento em que foi aberta.
- **Abertura** com a marca enquanto o painel carrega; depois de alguns segundos avisa para conferir a internet.
- **Tela indisponível**: quando uma nova tentativa falha, a tela é aberta de novo e mostra a hora da última tentativa e quantas falharam (o processo principal guarda só esses fatos); se o painel parou, diz isso e a hora.
- **Fechar = bandeja**: o botão fechar (ou Alt+F4) esconde a janela e mantém o MaWall aberto na bandeja do Windows; na primeira vez, uma notificação explica isso. Para encerrar, use **Sair do MaWall** (bandeja ou menu MaWall ⌄). Com impressão em andamento, sair continua pedindo confirmação; depois o painel recebe o seu `beforeunload` e, se tiver alterações não salvas, o MaWall pergunta "Sair mesmo assim?" (Continuar no MaWall | Sair sem salvar). Desligar ou sair da conta do Windows nunca fica esperando o MaWall; um desligamento cancelado não transforma o fechar em sair.
- **Sair não deixa caixa de erro na tela.** Até a 0.1.0-beta.4 (Windows e Mac), toda saída que passava pelo `beforeunload` do painel terminava com a caixa "A JavaScript error occurred in the main process" na tela: o painel fecha antes da janela e, no Electron 44, a view dele fica sem `webContents` (causa e prova em `auditoria/desktop-mac-20261004-desempenho/erro-ao-sair.md`). Corrigido. Como último recurso, um erro depois de a saída estar decidida vai para `mawall-saida.log` (Windows: `%APPDATA%\MaWall\logs`; Mac: `~/Library/Logs/MaWall`) em vez da caixa; na operação normal um erro continua aparecendo.
- **Atalhos** sem menu nativo: F10 (menu do MaWall; Shift+F10 continua sendo o menu de contexto do painel), F5/Ctrl+R (pede confirmação), Ctrl+= / Ctrl+- / Ctrl+0 (zoom de 58% a 173%), F11 (tela cheia, esconde a barra). Copiar e colar funcionam normalmente.
- **Lista de atalhos da barra de tarefas**: "Dispositivos" abre a janela de dispositivos (argumento exato `--mawall-open=devices`).
- **Pedido de saída do instalador**: com o MaWall aberto, `--mawall-quit=installer` exige histórico sem tentativas em envio ou incertas. O processo principal bloqueia novos envios antes de pedir o encerramento do painel; cancelar alterações não salvas libera a impressão. O instalador também confere o histórico persistido quando o aplicativo já está fechado. Resultado desconhecido ou pendente bloqueia a substituição. Aberto com esse argumento e nada rodando, o MaWall sai sem abrir.
- **Abrir uma cópia sem registrar atalhos:** no Windows, `--mawall-no-user-tasks` impede somente o registro da tarefa Dispositivos na lista de atalhos da barra de tarefas nesta execução. É útil ao examinar uma cópia temporária sem trocar o caminho dos atalhos já instalados. O argumento precisa ser exato. A identidade da janela, bandeja, notificações, impressão e confirmação ao sair continuam normais; ele não isola a conta nem escolhe um perfil. Sem esse argumento, o comportamento permanece o padrão. No Mac ele não muda o comportamento.
- **Tamanho e posição** da janela são lembrados em `window-state.json` (no perfil do usuário); se o monitor salvo não existir mais, a janela volta centralizada.

Com a janela na bandeja, o painel continua carregado e sem redução de timers: só a view do painel usa `backgroundThrottling: false`, então a página não é tratada como oculta e as atualizações periódicas seguem. Na beta.9, a central habilitada permanece no painel ao trocar de seção; ela depende da conexão e das permissões da sessão. A opção vem desligada. Isso ainda **não foi validado** em Windows real; confira em piloto antes de depender dela. No Mac a regra é outra: veja [Desempenho no Mac](#desempenho-no-mac).

- **Diagnóstico de desempenho** (menu **MaWall ⌄**, Windows e Mac; no Mac também no menu do aplicativo): mede o computador por 5 s e copia um texto simples para colar na conversa com o suporte. Traz CPU e memória de cada processo do MaWall (100% = um núcleo inteiro), recursos e placas de vídeo (`app.getGPUFeatureStatus`, `app.getGPUInfo('basic')`), sistema, arquitetura do app e Rosetta, tela (tamanho, escala, Hz), quadros por segundo do painel em 3 s, quantas animações estão rodando nele e, no mesmo intervalo, as tarefas longas e os quadros lentos do painel (se o clique demora porque ele está ocupado). Do painel sai só a seção (`/app/orders`), nunca o endereço inteiro, e nada de nome de usuário, de computador ou de impressora. No fim, o aviso "Diagnóstico copiado." (`src/diagnostics.cjs`).

## Preparar e gerar

Na raiz `restaurant-os`, com Node 22.23.4 e pnpm 11.26.0:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @restaurant-os/desktop setup:runtime
pnpm --filter @restaurant-os/desktop test
pnpm --filter @restaurant-os/desktop start
pnpm --filter @restaurant-os/desktop package:win
```

O runtime Electron só é baixado explicitamente para desenvolvimento desktop. As instalações dos serviços web/API não precisam executar esse postinstall.

O artefato fica em `apps/desktop/dist/MaWall-<versão>-windows-x64-setup.exe`. A versão publicada exige leitura e verificação do manifesto do canal; não é inferida do pacote local. A identidade visual reaproveita a geometria de `apps/web/src/design-system/v2/BrandMark.tsx`.

### Instalador (uma janela só)

Dois cliques e o MaWall instala sozinho, sem assistente, e abre quando termina, como o instalador do Claude:

- **Uma janela de 480×340** sem borda: a marca, "Instalando o MaWall" (ou "Atualizando o MaWall", "Reinstalando o MaWall"), uma barra fina de progresso real e a versão no rodapé. No fim, "Abrindo o MaWall…", a mesma frase da abertura do app. A janela só fecha quando a janela do MaWall aparece; se ela não aparecer em 20 s, o instalador diz que o MaWall foi instalado e onde encontrá-lo.
- **Tema** pelo modo de aplicativos do Windows (claro ou escuro); com alto contraste, fica o visual padrão do Windows. Cantos arredondados e borda no Windows 11; borda de 1 px no Windows 10. A marca vem em BMP para 100% a 300% de escala; o título usa Space Grotesk SemiBold, carregada só para o instalador.
- **A barra nunca volta para trás.** O plugin `MawallProgress` (`installer/mawall-progress.c`, 14 KB) dá a cada fase real do NSIS e da extração a sua faixa da barra. A barra é monocromática (a cor do texto sobre a cor da borda): progresso não é estado nem marca.
- **Sem escolhas:** instalação por usuário em `%LocalAppData%\Programs\MaWall`, sem senha de administrador; a atualização mantém a pasta e os atalhos anteriores. Atalhos no menu Iniciar e na área de trabalho. Os dados locais ficam ao desinstalar.
- **Antes de mudar qualquer coisa**, o instalador confere espaço em disco (duas vezes o app mais 150 MB), exige Windows 10 ou mais novo e trata um MaWall aberto sem nunca forçar o fechamento: da 0.1.0-beta.3 em diante ele pede para sair pelo `--mawall-quit=installer`; versões anteriores são fechadas pela bandeja, com instruções. Em todos os casos, "Repetir" ou "Cancelar", e nada foi alterado. Em modo silencioso (`/S`), sai com código de erro em vez de perguntar.
- O desinstalador continua o do NSIS, com as imagens lateral 164×314 e cabeçalho 150×57.

Arquivos: `assets/installer.nsh` (usa os ganchos do electron-builder 26.16.1, versão fixada), `assets/installer-mark-*.bmp`, `assets/installer-canvas-*.bmp`, `assets/installer-edge-*.bmp`, `assets/installer-space-grotesk-semibold.ttf` e `assets/x86-unicode/MawallProgress.dll`. As imagens saem de `node scripts/render-brand-assets.mjs`, a fonte de `python3 scripts/make-installer-font.py` (fontTools) e o plugin de `scripts/build-installer-plugin.sh` (MinGW i686). Os três geram arquivos idênticos byte a byte e não rodam nos testes.

Gerar no Linux também funciona: o electron-builder usa o Wine do sistema para montar o desinstalador (Ubuntu: `wine64` e `wine32:i386`).

As imagens do desinstalador e o selo da barra de tarefas também são gerados por `node scripts/render-brand-assets.mjs` (Chromium headless; `--chromium <caminho>` ou `MAWALL_CHROMIUM`) e versionados em `assets/`. O script não roda nos testes. As fontes Hanken Grotesk e Space Grotesk (subconjunto latino, `src/ui/fonts/`) acompanham suas licenças OFL.

## Arquitetura da janela

- `src/main.cjs`: `BaseWindow` com três `WebContentsView`: barra (`mawall-local://desktop/titlebar.html`), painel (origem oficial fixa) e abertura (`boot.html`, sem preload e sem IPC). Todas com `sandbox`, `contextIsolation`, `webSecurity`, sem integração Node, sem `webview`.
- `src/chrome.cjs`: paleta, `theme.css`, layout, título, zoom e atalhos (funções puras).
- `src/window-state.cjs`, `src/tray.cjs`, `src/local-protocol.cjs`: estado da janela, bandeja/atalhos do Windows e protocolo local com lista fixa de arquivos.
- `src/perf.cjs` e `src/diagnostics.cjs`: regras de desempenho (painel oculto no Mac, redimensionamento por quadro, chave de GPU do Mac Intel) e o Diagnóstico de desempenho, funções puras.
- `src/quit-guard.cjs`: último recurso da saída (erro depois de a saída estar decidida vai para o log, não para a caixa nativa).
- `src/mac.cjs` e `src/cups.cjs`: só do Mac (menu do aplicativo, menu do Dock, aviso do primeiro fechar; impressão RAW pelo `lp`). Em `src/main.cjs`, todo desvio do Mac fica atrás de `MAC` (`process.platform === 'darwin'`).
- A barra fala com o processo principal por `mawall:chrome:state` e `mawall:chrome:action` (lista fechada: `devices`, `menu`, `zoom-reset`; tentar de novo fica só na tela indisponível, por `mawall:retry`), aceitos só da própria barra, no frame principal e na URL exata.

## Mac

Requer macOS 13 Ventura ou mais novo · chip Apple ou Intel.

Dois apps, um por processador, com os nomes derivados da versão no inventário acima. O builder local atual gera assinatura ad-hoc, sem identidade Apple Developer ID nem notarização. Mesma janela, mesmo painel e mesmas regras de impressão do Windows; muda o que o macOS pede.

### O que muda no Mac

- **Botões do sistema à esquerda.** Fechar, minimizar e zoom ficam no canto esquerdo, centrados na barra de 40 px (`titleBarStyle: 'hiddenInset'`, `trafficLightPosition` 14 × 13). A barra reserva 76 px à esquerda e nada à direita; o botão **MaWall ⌄** e o ícone de impressoras vêm logo depois. Dispositivos tem a mesma moldura. O tema da barra acompanha o painel como no Windows; os botões do sistema seguem a aparência do macOS.
- **Menu do aplicativo**, que o macOS exige: **MaWall** (Sobre, Dispositivos… ⌘,, Recarregar tela… ⌘R, Ocultar ⌘H, Sair do MaWall ⌘Q), **Editar** (Desfazer, Refazer, Recortar, Copiar, Colar, Selecionar tudo; sem ele ⌘C e ⌘V não chegam ao painel), **Visualizar** (Tamanho original ⌘0, Ampliar ⌘= ou ⌘+, Reduzir ⌘-, Tela cheia ⌃⌘F) e **Janela** (Minimizar ⌘M, Zoom, Fechar janela ⌘W, lista de janelas). O zoom é o do MaWall (58% a 173%, porcentagem na barra), não o do Electron, que agiria na view com foco. O menu **MaWall ⌄** da barra continua, com os atalhos de ⌘.
- **Fechar esconde.** O botão vermelho (ou ⌘W) esconde a janela; o MaWall segue no Dock e na barra de menus, conectado. Um clique no ícone do Dock traz a janela. Na primeira vez, uma notificação diz: "Fechar só esconde a janela: ele segue no Dock e conectado. Para sair, use ⌘Q." Em tela cheia, a janela sai da tela cheia antes de se esconder (senão o espaço dela fica preto).
- **Sair** pelo ⌘Q, pelo Dock ou pelo **Sair do MaWall** passa pelo mesmo caminho do Windows: impressão em andamento e alterações não salvas continuam perguntadas. Sair da conta, reiniciar ou desligar (aviso `shutdown` do macOS) nunca esperam o MaWall: sem perguntas, e uma impressão em andamento fica incerta no histórico.
- **Barra de menus**: ícone modelo da marca (preto e transparência; o macOS pinta no tema), com Abrir o MaWall, Dispositivos… e Sair do MaWall. O clique abre o menu, como manda o macOS.
- **Dock**: o menu do ícone tem **Dispositivos…**, no lugar da lista de atalhos da barra de tarefas. `--mawall-open=devices` continua valendo; `--mawall-quit=installer` é ignorado (não existe instalador no Mac).
- **Impressão incerta**: "!" no ícone do Dock, no lugar do selo âmbar da barra de tarefas.
- **Textos**: "Mac" no lugar de "Windows" em Dispositivos, na tela indisponível, nas dicas da barra e nos diálogos. O processo principal marca o Mac no `theme.css` (`--ml-os: mac`); o Windows recebe a mesma folha de antes, byte a byte.

### Desempenho no Mac

Medido no Electron 44 do Windows, com o mesmo código (auditoria/desktop-mac-20261004-desempenho/shell.md e lisura-casca.md). Nada disso muda o Windows nem o visual do painel.

- **Janela escondida não gasta.** No Windows o painel nunca é pausado (impressão automática na bandeja). No Mac, depois da primeira carga do painel, a redução de segundo plano do Chromium fica **ligada**: com a janela fechada no Dock, minimizada, coberta por outra janela ou em outro espaço, a página fica "oculta", o painel pausa consultas e animações e nenhum quadro é desenhado (medido: 0,2% de um núcleo escondido, contra 40% antes, o mesmo que visível). Ela só passa a valer depois da primeira carga porque, ligada desde o início, a página carregava com a janela ainda escondida e a abertura demorava 1,7 s a mais. A redução sai só enquanto a impressão automática pode acontecer: tela de Pedidos (`/app/orders`) aberta **e** o interruptor do aparelho ligado. O preload informa o interruptor (só um booleano, só quando muda, lendo a mesma chave do painel, `mawall.orders.channel-auto-print`), e cada troca de tela decide de novo, menos a página indisponível, que mantém o estado (a impressão automática no Dock volta a consultar depois de uma queda de rede). A decisão vale antes de a janela sair da frente, porque o interruptor é ligado com ela na frente.
- **Redimensionar.** Um `resize` aplica o novo tamanho na hora; os que chegam no mesmo quadro (16 ms) viram um só no fim dele. Nos dois sistemas, um tamanho igual ao atual não é pedido de novo ao Chromium.
- **Abertura.** A conexão com o servidor (DNS, TCP, TLS) abre no início (`session.preconnect`), em paralelo ao resto. O pedido do painel sai antes das páginas locais e do menu, e a janela aparece **na hora**, com o fundo do último tema (`window-state.json`) na janela e nas três views, sem esperar a barra: medido em 2 núcleos, ela aparecia ~0,9 s depois do lançamento e passou a ~0,4 s (lisura-casca.md). A tela de abertura sai só quando o painel já desenhou o primeiro quadro depois de carregar (no máximo 1 s depois do `did-finish-load`), e não no `did-finish-load`, quando o React ainda monta a tela: antes ficavam ~110 ms de tela vazia entre o logotipo e o painel.
- **Um processo por site** (`--process-per-site`, todo Mac). A barra, a tela de abertura e Dispositivos (as três em `mawall-local://desktop`) dividem um processo, e o service worker do painel roda dentro do processo do painel. Medido em 2 núcleos: a abertura deixa de nascer num processo próprio disputando a CPU com o painel (o primeiro quadro do painel sai ~150 ms antes), o service worker deixa de ocupar um processo a mais sem janela (~120 MB de working set, ~30 MB privados, acordado a cada pedido do painel) e Dispositivos abre em ~220 ms em vez de ~390 ms. O painel continua sozinho no seu processo (outra sessão e outro site) e um iframe de outro site segue isolado.
- **Caches.** Nada no app limpa o cache do painel: a partição `persist:mawall` guarda o cache HTTP, o service worker do painel (os scripts pré-carregados) e o cache de código do V8 entre aberturas. Medido com o service worker instalado: os 43 scripts da abertura vêm dele, 0 byte pela rede. O cache de código do V8 não ajuda o painel, que é todo módulo ES: o Chromium 152 do Electron 44 grava o cache de módulos, mas não o reaproveita em módulo carregado em streaming, e no app real nem `v8CacheOptions` nem desligar o streaming mudam isso (desligar deixou a compilação no fio principal de 56 para 127 ms). Por isso o shell não mexe em nenhum dos dois.
- **Mac com chip Intel:** `--force_high_performance_gpu` (documentada pelo Electron: "Force using discrete GPU when there are multiple GPUs available"). MacBook Pro 15"/16" Intel têm a placa integrada (UHD 630) e uma Radeon. A primeira versão forçava a integrada para poupar bateria; o dado real do dono (04/10: UHD a 93-95% com o painel aberto, Radeon parada) mostrou que ela é o gargalo, então com duas placas o app usa a Radeon. Com uma placa só, nada muda. A aceleração por GPU continua ligada.
- **App para Intel num Mac com chip Apple** (Rosetta, mais lento e mais quente): uma vez, depois que o painel abre, "Este Mac tem chip Apple: baixe a versão para chip Apple", com o botão para [mawall.com.br/baixar#mac](https://www.mawall.com.br/baixar#mac). O "já avisado" fica em `window-state.json`.

### Impressão no Mac

- **Transporte**: `/usr/bin/lp -d <fila> -t "MaWall <tentativa>" -o raw <arquivo>`, sem shell, com ambiente fixo (`LC_ALL=C`, sem `HOME`, então o `~/.cups/lpoptions` não muda um envio RAW). Os bytes ESC/POS vão a um arquivo temporário 0600 numa pasta só do usuário, apagado em qualquer desfecho.
- **Filas**: a lista vem do próprio Electron (`getPrintersAsync`, que no Mac lê o CUPS). Só aparecem filas com nome dentro da regra do CUPS (sem espaço, "/", "#", aspas ou "?") e que não comecem com "-".
- **Resultado, com as regras do Windows**: "Enviado ao Mac" só quando o `lp` sai com 0 **e** informa o id do trabalho (`<fila>-<número>`, em qualquer idioma). Erro, saída diferente, mais de 2 KB de resposta ou 20 s sem resposta viram **incerto**. A aceitação pela fila não prova papel, o operador confere em Dispositivos e nada se repete sozinho. A gaveta usa o mesmo caminho, só manual e com confirmação.
- **O painel ainda imprime pelo navegador no Mac.** A ponte do app declara `platform: 'darwin'`, e o painel (`apps/web/src/lib/desktop-bridge.ts`) hoje só aceita `win32`. Folha de teste e gaveta funcionam em Dispositivos. Depois da validação física pelo Dispositivos, liberar no painel é aceitar `darwin` nessa checagem.

### Não validado em Mac real

Tudo acima foi testado com o Electron simulado dos testes (`node --test`), não num Mac. Falta conferir num Mac:

- **impressão**: térmica pelo CUPS com `-o raw` (algumas filas com driver recusam RAW), acentos, largura, corte, gaveta e fila parada;
- posição dos botões do sistema sobre a barra, arrastar a janela, duplo clique na barra;
- ícone da barra de menus e do Dock, menu do Dock, "!" no Dock;
- notificação do primeiro fechar (o macOS pode não mostrá-la para um app sem assinatura);
- **primeira abertura**: o aviso e o botão (OK ou Concluído), o "Abrir Mesmo Assim" e, se aparecer "está danificado", que o `xattr` do passo 5 de [Instalar no Mac](#instalar-no-mac-app-sem-assinatura-da-apple) resolve;
- sair da conta e desligar com impressão em andamento. Limite conhecido: se a pergunta de alterações não salvas já estiver na tela, ela segura o logout até ser respondida;
- **desempenho**: a temperatura e a CPU num Mac Intel de verdade (o Diagnóstico de desempenho traz os números), a pausa do painel escondido (fechar no Dock, minimizar, ⌘H, outra janela por cima) e a impressão automática de Pedidos com a janela no Dock, o redimensionamento ao vivo e o aviso do Rosetta num Mac com chip Apple;
- **abertura**: a janela aparece na hora sem clarão branco (tema claro e escuro), a tela de abertura sai sem tela vazia antes do painel, e com um processo por site a barra, a abertura, Dispositivos e o service worker do painel funcionam como antes (Monitor de Atividade: um processo "MaWall Helper (Renderer)" a menos).

### Gerar o Mac

O Electron e o electron-builder geram o Mac também fora do macOS. No Windows (ou Linux), com o Docker ligado, na pasta `apps/desktop`:

```powershell
node scripts/package-mac.mjs   # ~10 min na primeira vez; sem pnpm install
```

Tudo roda num contêiner `node:22.23.4-bookworm` fixado por digest, porque o `Electron.framework` é feito de links simbólicos que o disco do Windows não guarda: o app é copiado para o disco do contêiner e só os zips já conferidos voltam para `dist/`. Em ordem:

1. Instala `electron-builder` e `electron` com `npm ci`, a partir do `package-lock.json` versionado em `build/mac-builder/` (sem o binário Linux do Electron), e monta os dois `.app` (`--mac dir --arm64 --x64`), com o Electron 44.9.1 darwin baixado pelo electron-builder dos releases oficiais. `identity: null`: o electron-builder não assina. Os fuses são gravados sem `resetAdHocDarwinSignature`, que exigiria o `codesign` do macOS.
2. Assina cada `.app` ad-hoc e por inteiro (helpers, frameworks e binário principal) com o `rcodesign` 0.29.0 (apple-codesign), cujo SHA-256 fica fixado no script e é conferido com o checksum publicado no release. Sem hardened runtime, que com assinatura ad-hoc impediria o app de carregar os próprios frameworks.
3. Zipa cada `.app` preservando os links: `MaWall-<versão>-macos-arm64.zip` e `MaWall-<versão>-macos-x64.zip`.
4. Abre o zip de novo e confere a cópia aberta: árvore idêntica à assinada; todo Mach-O com assinatura ad-hoc válida e da arquitetura certa (o script refaz os hashes de cada página e slot, porque o `rcodesign verify` 0.29.0 tropeça no CMS vazio de toda assinatura ad-hoc); `CodeResources` arquivo a arquivo; `Info.plist` (macOS 13.0); integridade do `app.asar`; fuses. No chip Apple, uma assinatura quebrada vira "MaWall está danificado", sem "Abrir Mesmo Assim".

Ficam em `dist/` os dois zips, `macos-release.json` (nome, bytes e SHA-256 de cada um) e `macos-build.json` (versões das ferramentas, o SHA-256 do lockfile e o que foi conferido). O volume Docker `mawall-desktop-mac-cache` guarda os downloads para a próxima vez. `package:mac:dir` continua existindo para montar só os `.app`, sem assinar nem zipar.

#### Ferramentas fixadas (`build/mac-builder/`)

O `package.json` dessa pasta declara só `electron` e `electron-builder`, nas mesmas versões das `devDependencies` do app, e o `package-lock.json` fixa a árvore inteira: 283 pacotes, cada um com a URL do registro npm e a integridade sha512. Ela fica fora do workspace do pnpm porque o build roda com npm, no Linux do contêiner. O `package-mac.mjs` confere o par antes de subir o Docker: se o lockfile não fixar as versões do app, ele para e pede um lockfile novo. O teste `package.test.cjs` faz a mesma conferência.

Ao subir o Electron ou o electron-builder no `package.json` do app, atualize também `build/mac-builder/package.json` e gere o lockfile de novo, na mesma imagem do build (PowerShell, na pasta `apps/desktop`):

```powershell
$img = 'node:22-bookworm@sha256:363e1587494626837fa7f9a23bdb453d13b0ff3c67c705c2805cfc69c2d2fad7'
docker run --rm --mount "type=bind,source=$PWD\build\mac-builder,target=/work" `
  --mount type=volume,source=mawall-desktop-mac-cache,target=/cache -w /work -e npm_config_cache=/cache/npm `
  $img npm install --package-lock-only --no-audit --no-fund --ignore-scripts
```

O lockfile atual saiu desse comando em 03/10/2026, com o npm 10.9.9 da imagem e `--prefer-offline`, para reaproveitar os metadados que o build do beta.4 tinha deixado no cache. No mesmo contêiner, a árvore do `npm ci` saiu idêntica, pacote a pacote (caminho, nome e versão), à do comando antigo (`npm install` sem lockfile, com o mesmo cache): 283 pacotes, o mesmo número que o build do beta.4 instalou. Os zips do beta.4 não foram gerados de novo.

O ícone do app sai de `assets/icon-mac.png` (1024 px, a arte de `icon.svg` na grade de ícones do macOS). O `package-mac.mjs` monta o `.icns` (16 a 1024 px, reduções pelo ImageMagick da imagem Docker) e o entrega pronto ao electron-builder: a partir de PNG, o electron-builder 26 baixaria um conversor à parte, e o build reprova qualquer download além dos zips do Electron. O ícone da barra de menus é `assets/trayTemplate.png` (16 px) e `@2x` (32 px). As três imagens saem de `node scripts/render-mac-assets.mjs`, só com Node, idênticas byte a byte a cada execução, e o script não roda nos testes. `Info.plist` recebe `LSMinimumSystemVersion` 13.0 e a categoria Negócios.

### Instalar no Mac (app sem assinatura da Apple)

O guia para as pessoas é a página [mawall.com.br/baixar#mac](https://mawall.com.br/baixar#mac). Estes passos dizem o mesmo que ela; mudou um, muda o outro.

1. Baixe o zip do seu Mac. Para saber o processador: menu Apple → Sobre Este Mac ("Chip Apple M…" = arm64; "Processador Intel" = x64).
2. Abra o zip e arraste o **MaWall** para **Aplicativos**.
3. Abra o MaWall. O macOS avisa que não pode verificar o desenvolvedor: clique em **OK** ou **Concluído** (o nome do botão no macOS 15), nunca em "Mover para o Lixo".
4. Abra **Ajustes do Sistema → Privacidade e Segurança**. Em "O MaWall foi bloqueado…", clique em **Abrir Mesmo Assim** e confirme com a senha ou o Touch ID.
5. Só se o Mac disser que o MaWall "está danificado" (aviso sem "Abrir Mesmo Assim"): colar no Terminal `xattr -dr com.apple.quarantine /Applications/MaWall.app`, apertar Enter e abrir de novo. Vale só para o MaWall baixado da página.
6. Daí em diante ele abre normalmente. Uma versão nova repete os passos 3 e 4; o 5, só se o aviso de danificado voltar.

Nunca orientar ninguém a desligar o Gatekeeper (`spctl --master-disable`, "Qualquer lugar" em Privacidade e Segurança) nem a usar `sudo`. O único comando aceito é o `xattr` do passo 5, restrito a `/Applications/MaWall.app`: tirar a quarentena de uma pasta inteira (Downloads, Aplicativos) liberaria também o que não é nosso. O `shasum -a 256` da página só confere o arquivo baixado e não libera nada.

## Distribuição

O build local sem certificado gera um **piloto não assinado**, destinado à validação interna. Não tratar como distribuição pública homologada. Assinatura de código, canal de downloads e atualização/rollback precisam ser definidos antes da oferta aos restaurantes. Não orientar usuários a desativar SmartScreen ou antivírus.

### Link de download (piloto)

O link para as pessoas é [mawall.com.br/baixar](https://mawall.com.br/baixar), página do siteMaWall. O botão passa por `/baixar/windows`, que redireciona (307) para o arquivo, e o `scripts/release-windows.mjs` do site troca a versão. A 0.1.0-beta.3 foi enviada pelo painel da Cloudflare, na raiz do bucket.

O instalador vai para o Cloudflare R2 do dono, com link público `r2.dev` (limitado, para o dono e o piloto; um domínio próprio vem antes da oferta aos restaurantes):

```powershell
pnpm --filter @restaurant-os/desktop package:win
pnpm --filter @restaurant-os/desktop publish:win -- --dry-run   # mostra o que seria publicado
pnpm --filter @restaurant-os/desktop publish:win
```

- Variáveis de ambiente, configuradas no ambiente e nunca no chat nem no repositório: `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Opcionais: `R2_BUCKET` (padrão `mawall-downloads`) e `R2_PUBLIC_URL`.
- Cada versão fica em `windows/<versão>/MaWall-<versão>-windows-x64-setup.exe` e nunca é sobrescrita. O script baixa o arquivo de volta pelo link público e confere tamanho e SHA-256; só então grava `windows/latest.json` (versão, link, bytes, SHA-256, `signed: false`), o único arquivo que muda.
- A assinatura SigV4 (`scripts/lib/sigv4.mjs`, sem dependências) é testada contra o vetor publicado pela AWS.

**Mac**, na mesma ordem e com o wrangler já autenticado do dono (rodar em `services/external-watchdog`):

1. para cada zip de `dist/`, conferir que a chave não existe (`pnpm exec wrangler r2 object get mawall-downloads/macos/<versão>/<zip> --remote --pipe` precisa responder "The specified key does not exist") e só então enviar com `pnpm exec wrangler r2 object put mawall-downloads/macos/<versão>/<zip> --file <caminho absoluto> --remote --content-type application/zip`;
2. baixar cada zip de volta pelo link público e conferir tamanho e SHA-256 com o `dist/macos-release.json`;
3. só então gravar os links e `publishedAt` no `dist/macos-release.json` e enviá-lo como `macos/latest.json` (`application/json; charset=utf-8`, `no-cache`), o único arquivo do Mac que muda.

A 0.1.0-beta.4 do Mac foi publicada assim em 03/10/2026.

Não publicar secrets dentro do pacote. As credenciais dos provedores continuam no backend; o cliente usa sua sessão separada. Chaves de assinatura pertencem ao ambiente restrito de build.

## Validação física pendente

Registrar modelo, conexão USB/rede e driver da impressora; modelo/ligação da gaveta. Validar papel, acentos, largura, corte, papel acabando, dispositivo desconectado, reinício e queda depois do envio. Confirmar que uma tentativa incerta não se repete automaticamente e que uma reimpressão legítima continua possível após conferência.

O transporte RAW exige impressora compatível com o vocabulário ESC/POS do MaWall. PDF e impressoras que exigem outro protocolo não são destinos térmicos válidos.

A gaveta usa o pulso ESC/POS padrão `ESC p 0 25 250`. Compatibilidade elétrica, conector, driver e modelo precisam ser confirmados antes do teste. O controle manual é local ao usuário do Windows, inclusive na janela de dispositivos sem login no servidor; não substitui autorização/auditoria de operações financeiras. Abertura automática vinculada à venda e permissão do caixa permanece fora deste piloto.

A nova janela (barra própria, Snap Layouts, bandeja, notificação, lista de atalhos, selo, DPI 125/150%) e o instalador de uma janela (testado no Wine: instalação nova, progresso que não volta, detecção da janela do MaWall) ainda não foram validados em Windows real; veja `docs/releases/desktop-windows-pilot-2026-09-24.md`.
