# Erro ao sair do MaWall Desktop (04/10/2026)

**Queixa do dono:** ao sair do MaWall aparece a caixa nativa "A JavaScript error occurred in the main process / Uncaught Exception ..." e ela fica na tela. Acontece no Windows instalado (0.1.0-beta.3, publicado em 25/09) e no Mac (0.1.0-beta.4, `c5dbbc63`). E o dono tem razão: **"isso já tinha também"**. O defeito existe desde a 0.1.0-beta.2 (`272c28fd`, 24/09), quando a janela passou a ser `BaseWindow` com três `WebContentsView`.

## Resumo

- **Uma causa só, a mesma nas três versões e nos dois sistemas.** Na saída o painel fecha primeiro (`releasePanel` → `contents.close({ waitForBeforeUnload: true })`) e a janela fecha depois. No Electron 44, quando a `WebContents` de uma `WebContentsView` é destruída, `view.webContents` passa a ser **`undefined`** (medido no Electron real). O `'closed'` da janela (`onMainClosed`) lia `view.webContents.isDestroyed()` na view do painel e lançava `TypeError: Cannot read properties of undefined (reading 'isDestroyed')`.
- O manipulador padrão do Electron transforma essa exceção na caixa `A JavaScript error occurred in the main process`, aberta **2 ms depois do `quit`** (medido). A caixa é modal e segura o processo, por isso fica na tela depois que tudo já fechou.
- **Por que os testes não viram:** a `WebContentsView` falsa de `test/main.test.cjs` continuava devolvendo `webContents` depois de destruída, e o Electron real não devolve.
- **Correção:** `liveContents(view)` em `src/main.cjs`, usada no `onMainClosed` e na fachada `viewFacade.isDestroyed` (o mesmo defeito latente: qualquer `appContents()` ou `authorizeSender` entre o painel fechar e a janela fechar lançava o mesmo TypeError). Como último recurso há `src/quit-guard.cjs`: ele só entra com a saída já decidida, grava o erro em `mawall-saida.log` e deixa a saída terminar sem caixa. Na operação normal nada muda, e um erro continua mostrando a caixa.
- **Prova no Electron 44.4.4 real:** as 34 execuções da árvore corrigida (caminhos e variantes, Windows e Mac) saem com código 0, sem exceção, sem caixa e sem `mawall-saida.log`. Antes da correção, 24 das 29 execuções lançavam a exceção. As 5 limpas não passam pelo `beforeunload` do painel; veja a tabela.

## Como foi reproduzido (sem incomodar o dono)

A bancada fica em `sair-raw/`. São `app/hook.cjs`, `app/harness.cjs`, `run.sh`, `matrix.sh`, `summarize.mjs` e `stacks.cjs`.

- Roda no Electron 44.4.4 oficial (`apps/desktop/node_modules/electron/dist/electron.exe`), com o `main.cjs` de cada versão carregado sem alteração:
  - **beta.3:** `72113d9f`. O `app.asar` instalado em `%LocalAppData%\Programs\MaWall` foi extraído só para leitura (`asar-extract.cjs`) e é idêntico byte a byte a esse commit, nos 12 arquivos de `src/`.
  - **beta.4:** `c5dbbc63`.
  - **Árvore atual:** antes (`at0`) e depois (`at1`) da correção.
  - As fontes de `72113d9f` e `c5dbbc63` vieram de `git show` para `src-beta3/` e `src-beta4/`.
- O Mac é emulado dentro do `main.cjs` (`process.platform` = `darwin`), como na bancada de desempenho.
- `hook.cjs` é carregado por `NODE_OPTIONS=--require` antes de tudo. Ele registra `uncaughtException` e `unhandledRejection`, grava a pilha inteira em `out/<rótulo>.log` e o processo sai com 99. Com esse ouvinte o Electron não abre a caixa.
- **Execuções "sem gancho"** (`SAIR_NOHOOK=1`): o gancho sai, fica só o manipulador padrão do Electron, e `dialog.showErrorBox` é interceptado e registrado.
  - Antes de injetar qualquer coisa, a bancada confere que o `import('electron').dialog` usado pelo Electron é o mesmo objeto interceptado (`caixa-interceptada: true`).
  - É a reprodução fiel do que o dono vê: a caixa com o texto exato, só que sem aparecer na tela.
- **Nada aparece na tela do dono:**
  - as janelas abrem com `showInactive`, sem foco, e só uma faixa de 170×22 px fica dentro da área de trabalho;
  - diálogos e menus são respondidos pela bancada;
  - não sai notificação;
  - perfil novo por execução em `sair-raw/profile-*`, apagado no fim;
  - todo `electron.exe` com `sair-raw` na linha de comando é encerrado depois de cada execução, e no fim não sobrou nenhum.
- **O painel** é uma página local servida na origem oficial, só dentro da sessão de teste, em três modos: pronto, carregando para sempre e falha de rede. Uma execução por versão usou a **tela de login de produção**, só GET, sem login e sem escrita.
- **A impressão** usa uma fila falsa (`MaWall_Teste`). O envio só responde quando a janela fecha, e um recibo incerto fica semeado no histórico. Nada chega a impressora de verdade.

## Caminhos × versões

"TypeError" é sempre o mesmo `Cannot read properties of undefined (reading 'isDestroyed')` em `onMainClosed`. O Mac é emulado.

| Caminho de saída | beta.3 Windows | beta.4 Windows | beta.4 Mac | atual antes Win / Mac | **atual depois** Win / Mac |
|---|---|---|---|---|---|
| "Sair do MaWall" na bandeja (Mac: ícone da barra de menus) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| "Sair do MaWall" no menu MaWall ⌄ da barra (IPC real da barra) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| ⌘Q (menu do aplicativo do Mac) | não existe | não existe | TypeError | — / TypeError | **— / 0** |
| Ctrl+Q no Windows (tecla real no painel) | não sai (não há atalho) e depois Sair = TypeError | — | — | — | **não sai; Sair = 0** |
| Instalador `--mawall-quit=installer` (2ª instância real) | TypeError (a 2ª instância sai com 0) | TypeError | não existe no Mac | TypeError / — | **0 (2ª: 0) / —** |
| Instalador sem MaWall aberto | 0 | 0 | — | 0 / — | **0 / —** |
| Encerrar sessão do Windows (WM_QUERYENDSESSION + WM_ENDSESSION reais via SendMessage) | limpo¹ | limpo¹ | — | limpo¹ | **limpo¹** |
| Restart Manager (WM_QUERYENDSESSION + WM_CLOSE reais) | 0 | 0 | — | 0 | **0** |
| Desligar ou sair da conta no Mac (`powerMonitor` 'shutdown') | — | — | 0 | — / 0 | **— / 0** |
| Com a janela Dispositivos aberta (`--mawall-open=devices`) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| Impressão em andamento ("Sair mesmo assim") + recibo incerto no histórico | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0**² |
| Painel com `beforeunload` → "Sair sem salvar" | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| "Continuar no MaWall" e depois sair de novo | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| Painel ainda carregando (abertura na frente) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| Página indisponível (sem rede) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| Saída pedida durante a abertura (janela ainda escondida) | TypeError | TypeError | TypeError | (não medido) | **0 / 0** |
| Fechar para a bandeja (Mac: Dock) e depois sair | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| Clique duplo e triplo em Sair (0, 0 e 30 ms) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |
| Painel de produção (login real, só GET) | TypeError | TypeError | TypeError | TypeError / TypeError | **0 / 0** |

¹ Depois do WM_ENDSESSION o próprio Electron encerra o processo uns 200 ms depois do evento `session-end`, sem rodar `before-quit`, `close` nem `will-quit`, e o código de saída é 0. Não há JS de saída para lançar.
² O envio falso responde **depois** do `'closed'` da janela. A gravação no histórico, o resumo da barra e a resposta do IPC ao painel já destruído não lançam nada.

Os caminhos limpos já antes da correção são justamente os que **não** dão o `beforeunload` ao painel: a sessão terminando, o Restart Manager, o desligamento do Mac e o instalador sem nada aberto. Neles a janela fecha com a `WebContents` do painel ainda viva. Os resultados por execução estão em `sair-raw/out/resumo-{b3,b4,at0,at1}.txt` e `.json`, e os logs completos em `sair-raw/out/*.log`.

### Pilhas capturadas

Os caminhos estão encurtados a partir da raiz do repositório.

beta.3 (`72113d9f`, idêntica ao app instalado), Windows, bandeja:

```
TypeError: Cannot read properties of undefined (reading 'isDestroyed')
    at SairBaseWindow.onMainClosed (src-beta3\src\main.cjs:540:35)
    at SairBaseWindow.emit (node:events:526:24)
    at src-beta3\src\main.cjs:763:51
```

beta.4 (`c5dbbc63`), Windows e Mac. A pilha é a mesma em ⌘Q, bandeja, menu e Dispositivos:

```
TypeError: Cannot read properties of undefined (reading 'isDestroyed')
    at SairBaseWindow.onMainClosed (src-beta4\src\main.cjs:581:35)
    at SairBaseWindow.emit (node:events:526:24)
    at src-beta4\src\main.cjs:859:51
```

Árvore atual antes da correção: `onMainClosed (restaurant-os\apps\desktop\src\main.cjs:771:35)` ← `main.cjs:1090:51`.

- **A linha de cima** (`540`, `581`, `771`) é `if (view && !view.webContents.isDestroyed()) view.webContents.close();`.
- **A de baixo** (`763`, `859`, `1090`) é o `app.quit()` dentro de `releasePanel().then(...)`: o `app.quit()` fecha a janela de forma síncrona e o `'closed'` dispara ali mesmo.

**Reprodução fiel, sem gancho** (`b3-win-tray-semgancho`, `b4-mac-cmdq-semgancho`). É a caixa que o dono vê, registrada pelo manipulador padrão do Electron:

```
[quit t=390 ms code=0]
[caixa nativa t=392 ms] A JavaScript error occurred in the main process
Uncaught Exception:
TypeError: Cannot read properties of undefined (reading 'isDestroyed')
    at SairBaseWindow.onMainClosed (src-beta3\src\main.cjs:540:35)
    ...
```

Na árvore corrigida, a mesma execução (`at1-win-tray-semgancho` e `at1-mac-cmdq-semgancho`) termina em `quit code=0` sem caixa.

Nenhum outro suspeito apareceu em nenhum caminho:

- objeto destruído no `will-quit`;
- `stateSaver` ou histórico depois do fim;
- bandeja ou menu depois de destruídos;
- resposta de IPC a remetente destruído;
- temporizadores depois do `quit`;
- rejeição de `close()` ou `executeJavaScript*`;
- `session-end`.

Toda exceção capturada em todas as execuções é a mesma linha.

## Correções (árvore atual, edição cirúrgica)

`src/main.cjs`:

- **`liveContents(view)`** (linha 115) devolve a `WebContents` viva da view ou `null`. Um comentário explica que no Electron 44 `view.webContents` vira `undefined` depois de destruída.
- **`onMainClosed`** (linha 796) virou `for (const view of [bootView, chromeView, appView]) liveContents(view)?.close();`. Era a causa da caixa.
- **`viewFacade.isDestroyed`** (linha 126) virou `!mainWindow || mainWindow.isDestroyed() || !liveContents(getView())`. Era o mesmo defeito, ainda latente.
- **Último recurso:** `quitGuard = createQuitErrorGuard(...)` (linha 58), ligado com `quitGuard.arm()` em dois lugares:
  - no `before-quit` que decide sair, junto de `quitting = true` (linha 1123);
  - no fechar de verdade da janela principal, `onMainClose` com `quitting || sessionEnding` (linha 761), que cobre o Restart Manager (a janela fecha antes de qualquer `before-quit`) e o desligamento do Mac.
- O log fica em `app.getPath('logs')/mawall-saida.log`: no Windows `%APPDATA%\MaWall\logs`, no Mac `~/Library/Logs/MaWall`. Se `logs` falhar, usa `userData/logs`.

`src/quit-guard.cjs` (novo):

- Basta existir **um** ouvinte de `uncaughtException` para o Electron não mostrar a caixa. Por isso os ouvintes só entram no `arm()`, uma vez só e sem volta.
- Cada erro vira data e hora, tipo, `MaWall <versão> <sistema>` e a pilha inteira, com gravação síncrona porque o processo está saindo.
- O log tem teto de 256 KiB. Passou disso, recomeça.
- Escrever nunca lança: sem disco, sem caminho ou sem versão, a saída segue sem caixa e, sem versão, o erro ainda é gravado.
- O processo não é forçado a sair (`app.exit`): a saída que já estava em curso termina sozinha, como nas medições.

Fora isso, o Windows não muda:

- mesmas perguntas, na mesma ordem;
- mesmo `beforeunload`;
- mesma bandeja;
- nenhum texto novo na interface.

O README ganhou o item "Sair não deixa caixa de erro na tela" e `src/quit-guard.cjs` na arquitetura. `dismissBoot` ficou como estava: a `WebContents` da abertura só fecha ali ou no `onMainClosed`, e nenhum teste mostra outro caminho.

## Testes (`node --test test/*.test.cjs`: 149 de 149 verdes; antes eram 142)

`test/main.test.cjs`:

- **Fake fiel opcional** `realViewContents`: como no Electron 44, a view responde `webContents` `undefined` depois de destruída. É opcional porque testes antigos leem o painel pela view depois de sair.
- **Fake de `process.on`** (`processEvents`): os ouvintes do `main.cjs` nunca vão para o processo do executor de testes.
- **"quitting with Electron 44 views ... reaches the end on every path, Windows and Mac"** cobre 10 caminhos:
  - bandeja;
  - menu da barra pelo IPC;
  - instalador;
  - fechar para a bandeja e Sair;
  - dois cliques;
  - "Sair sem salvar";
  - painel carregando;
  - ⌘Q;
  - ícone da barra de menus;
  - fechar para o Dock e ⌘Q.
- **"between the panel closing and the window closing, the bar still answers instead of throwing"** cobre a fachada.
- **"last-resort quit guard ..."** confere:
  - nenhum ouvinte na operação, ao fechar para a bandeja e depois de "Continuar no MaWall";
  - ouvintes ligados no `before-quit` que decide sair (`[0, 0, 1]`), uma vez só;
  - o log com a pilha e com um valor que não é `Error`;
  - o Restart Manager ligando no `'closed'` antes de qualquer outra coisa;
  - o Mac ligando no desligamento.

`test/quit-guard.test.cjs` (novo, 4 testes): só escuta depois de `arm`, uma vez só; formato do log; teto de tamanho; sem disco, sem caminho ou sem versão nunca lança.

**Mutações** (cópia em rascunho, cada uma aplicada sozinha e revertida):

| Mutação | Teste que reprova |
|---|---|
| M1 `onMainClosed` volta a `view.webContents.isDestroyed()` | "quitting with Electron 44 views" com **o mesmo** `TypeError: Cannot read properties of undefined (reading 'isDestroyed')` do Electron real |
| M2 fachada volta a `view.webContents.isDestroyed()` | "between the panel closing ..." (TypeError em `Object.isDestroyed`) |
| M3 sem `arm()` no `before-quit` | "last-resort quit guard" |
| M4 sem `arm()` no fechar de verdade | "last-resort quit guard" (Restart Manager) |
| M5 guarda ligada desde o início | "last-resort quit guard" (esconderia erros na operação) |
| M6 escrita do log sem `try` | "without a disk ..." |
| M7 sem teto do log | "the log never grows past its limit" |
| M8 `arm()` sem idempotência | 2 testes |
| M9 só `uncaughtException` | 3 testes |
| M10 versão que falha derruba o log | "without a disk ..." |

## Prova no Electron real (árvore corrigida)

- **`matrix.sh atual at1 ambos`:** 16 caminhos no Windows (mais a 2ª instância do instalador) e 14 no Mac emulado, mais o Ctrl+Q e 2 execuções sem gancho. São 34 execuções, todas com código de saída 0, nenhuma exceção e nenhuma caixa. Nenhum `mawall-saida.log` foi criado: a guarda nunca precisou engolir nada. Detalhes em `out/matrix-at1.txt` e `out/resumo-at1.txt`.
- **A guarda, sem gancho** (`g-*` = árvore corrigida; `c-*` = beta.4 como controle):
  - **`*-injeta-saida`:** exceção no `'closed'` da janela, exceção no `will-quit` e promessa rejeitada no `will-quit`.
    - Controle beta.4: duas caixas nativas, a do defeito real e a da exceção injetada.
    - Corrigida: código 0, nenhuma caixa, e as três entradas em `mawall-saida.log` (cópias em `out/g-win-injeta-saida.mawall-saida.log` e `out/g-mac-injeta-saida.mawall-saida.log`).
  - **`*-injeta-normal`:** exceção com o MaWall aberto e trabalhando. Na corrigida, **a caixa do Electron continua aparecendo** (`A JavaScript error occurred in the main process / Uncaught Exception: Error: exceção de teste na operação normal`), e a saída seguinte é limpa. A guarda não esconde erro de operação.
- **Rejeição de promessa sem ouvinte:** no processo principal o Electron 44 só imprime `UnhandledPromiseRejectionWarning`, sem caixa. A guarda grava a rejeição no log, por completude.

## O que ainda falta para o dono não ver mais a caixa

- **Builds novos.** A correção está na árvore de trabalho (`perf/desktop-mac-intel`), sem commit, conforme as regras desta tarefa. O Windows instalado (0.1.0-beta.3) e o Mac (0.1.0-beta.4) continuam mostrando a caixa até um build novo de cada um ser instalado.
- **Mac de verdade.** No Mac a prova é por emulação. O defeito é do núcleo do Electron (`WebContentsView.webContents`), igual nos dois sistemas, e a pilha do Mac é a mesma linha. Ainda assim, o caminho nativo do ⌘Q (`NSApp terminate:`) só se confirma num Mac de verdade com o build novo.

## Veredito do verificador independente (04/10/2026, 10:20–10:40)

**VERDE.** Na árvore atual (`src/*.cjs` com sha256 `7baa34498a16…`, igual do começo ao fim, 229 execuções), nenhuma saída lança exceção, nenhuma rejeição fica sem tratamento, nenhuma caixa aparece e o código de saída é sempre 0. A guarda só entra na saída: na operação normal a caixa do Electron continua aparecendo. Os testes do desktop passam (149 de 149, rodados duas vezes).

### Como verifiquei (bancada própria, não a de quem corrigiu)

A bancada fica em `sair-raw/verificador/`: `vhook.cjs`, `vrun.sh`, `vmatrix.sh`, `vrapid.sh`, `vguard.sh`, `vextra.sh`, `vsum.mjs`, `vfid.mjs` e `vtable.mjs`. Os resultados de cada execução estão em `out/resultados.jsonl` e os logs em `out/<rótulo>.log`.

- **Outro gancho.** `vhook.cjs` entra por `NODE_OPTIONS=--require`, antes do init do Electron, e é o primeiro ouvinte de `uncaughtException` e `unhandledRejection`. Toda exceção vai com a pilha inteira para o log e o processo sai com 99. Avisos de rejeição também contam.
- **Outro jeito de carregar.** O MaWall roda pela entrada de verdade (`apps/desktop/package.json` → `src/main.cjs`), sem `vm`. Só o `require('electron')` dos arquivos de `src/` recebe janelas sem foco num canto de 162×21 px, menus que não abrem, diálogos respondidos pela bancada e notificações suprimidas.
- **Mac emulado de outro jeito.** Os 16 arquivos de `src/` (não só o `main.cjs`) veem `process.platform = 'darwin'`, na mesma linha 1, então as linhas das pilhas não mudam.
- **As views** são identificadas por `web-contents-created`, sem subclasse de `WebContentsView`. Assim o getter `view.webContents` é exatamente o do Electron.
- **Antes de tudo, a bancada provou que enxerga o defeito.** As mesmas execuções nas fontes de `c5dbbc63` (beta.4) e `72113d9f` (beta.3), tiradas por `git show` para `verificador/ctrl-b4` e `ctrl-b3`, lançam o `TypeError ... (reading 'isDestroyed')` em `onMainClosed` (`main.cjs:581:35` e `540:35`).
- **"Sem gancho"** (`V_NOHOOK=1`): só o manipulador padrão do Electron. `dialog.showErrorBox` fica interceptado e registrado. Antes de qualquer injeção, a bancada conferiu que o `import('electron').dialog` usado pelo Electron é o mesmo objeto interceptado (`same: true`).

### Resultado por caminho

Cada célula dá execuções dentro da expectativa / execuções. Na árvore atual, "limpo" quer dizer: código 0, 0 exceções, 0 rejeições, 0 caixas, nenhum `mawall-saida.log` e o roteiro conferido nas marcas do log (por exemplo, o diálogo respondido ou a janela de fato aberta). Os controles são a beta.4 (Windows / Mac emulado) e a beta.3 (Windows), com 1 execução cada.

| Caminho de saída | Windows atual | Mac emulado atual | Controle beta.4 | Controle beta.3 |
|---|---|---|---|---|
| "Sair do MaWall" na bandeja / ícone da barra de menus | 3/3 limpo | 3/3 limpo | TypeError / TypeError | TypeError |
| "Sair do MaWall" no menu MaWall ⌄ (IPC real da barra) | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| ⌘Q (item do menu do aplicativo) | — | 3/3 | — / TypeError | — |
| Ctrl+Q real no painel, depois Sair | 3/3 (Ctrl+Q não sai) | — | TypeError | TypeError |
| Instalador `--mawall-quit=installer` (2ª instância real) | 3/3 (2ª sai com 0) | — | TypeError | TypeError |
| Instalador sem MaWall aberto | 3/3 | — | 0 | 0 |
| Encerrar sessão (WM_QUERYENDSESSION + WM_ENDSESSION reais) | 3/3¹ | — | 0¹ | 0¹ |
| … com Dispositivos aberto | 3/3¹ | — | — | — |
| Restart Manager (WM_QUERYENDSESSION `ENDSESSION_CLOSEAPP` + WM_CLOSE) | 3/3 | — | 0 | 0 |
| … com Dispositivos aberto / com janela auxiliar do painel | 3/3 e 3/3 | — | — | — |
| Desligar o Mac (`powerMonitor` 'shutdown'), também com Dispositivos aberto | — | 3/3 e 3/3 | — / 0 | — |
| Dispositivos aberto pelo argumento / pelo menu | 3/3 e 3/3 | 3/3 e 3/3 | TypeError / TypeError | TypeError |
| Impressão em andamento → "Sair mesmo assim" (recibo incerto no histórico) | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Impressão em andamento → "Aguardar", depois Sair | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Só um recibo incerto no histórico | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| `beforeunload` → "Sair sem salvar" | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| `beforeunload` → "Continuar no MaWall", depois Sair | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Painel ainda carregando | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Página indisponível (sem rede) | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Fechar para a bandeja (Mac: Dock), depois sair | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Quatro cliques em Sair (0, 0, 30 e 250 ms) | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Saída durante a abertura | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Painel de produção (tela de login real, só GET) | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Janela auxiliar do painel aberta (`window.open`) | 3/3 | 3/3 | TypeError / TypeError | TypeError |
| Janela auxiliar com `beforeunload` | 1/1 | 1/1 | TypeError (Windows) | — |
| 20 ciclos abrir→sair, atraso de 97 a 1.649 ms depois da bandeja | 20/20 | 20/20 | — | — |
| Varredura fina da abertura, 0 a 380 ms (passo de 20 ms) | 20/20 | 20/20 | — | — |
| **Sem gancho:** bandeja, `beforeunload`, Dispositivos | 3/3, sem caixa | 3/3, sem caixa | **caixa** com o TypeError (Windows e Mac) | **caixa** |
| **Sem gancho:** exceção na operação normal | caixa aparece 1/1 | caixa aparece 1/1 | — | — |
| … depois de "Continuar no MaWall" / de fechar para a bandeja ou o Dock / de "Aguardar" a impressão | caixa aparece 3/3 | caixa aparece 3/3 | — | — |
| **Sem gancho:** exceção no `'closed'` + exceção e rejeição no `will-quit` | 0 caixas, 3 entradas no log, código 0 | idem | 2 caixas | — |
| **Sem gancho:** exceção no `'closed'` pelo Restart Manager / ao desligar o Mac | 0 caixas, 1 entrada | 0 caixas, 1 entrada | — | — |

¹ O processo termina sozinho uns 200 ms depois do `session-end`, sem `before-quit` nem `quit`, com código 0.

- **Ritmo das execuções:** 3 repetições de cada caminho, mais os 80 ciclos rápidos.
- **Abertura coberta pelas varreduras rápidas:** janela ainda escondida com o painel carregando (Windows), janela visível com o painel carregando (Mac) e painel já carregado. Todos limpos.

**Totais:**

- **Árvore atual:** 229 execuções.
  - 217 saídas comuns: todas com código 0, nenhuma exceção, nenhuma caixa e nenhum `mawall-saida.log`.
  - 12 de guarda, todas como esperado.
- **Controles:** 65 execuções.
  - Todo caminho que passa pelo `beforeunload` do painel lança a exceção na beta.4 e na beta.3.
  - Os caminhos que não passam por ele saem limpos também nas versões publicadas: sessão, Restart Manager, desligar o Mac e instalador sozinho.
  - A única execução fora da expectativa é `x-b4-win-auxiliar-beforeunload`. Era um controle marcado de propósito como "limpo" e mostra o defeito na beta.4.

**Também conferido:**

- **A guarda não fica ligada à toa.** O número de ouvintes no log é 2 (o da bancada e o do Electron) durante a operação, depois de "Continuar no MaWall", depois de "Aguardar" e com a janela na bandeja ou no Dock. Só passa a 3 no `before-quit` que decide sair, ou no `close` de verdade (Restart Manager, desligar o Mac).
- **Saída que não termina:** em nenhum caso a saída foi cancelada depois de a guarda ligar. A janela auxiliar com `beforeunload` fecha junto e o processo sai.
- **Testes:** `node --test test/*.test.cjs` dá 149 de 149, às 10:25 e às 10:40 com a mesma árvore.
- **Mutações refeitas por mim** numa cópia no rascunho, apagada depois. Cada uma reprova 1 teste:

  | Mutação | Teste que reprova |
  |---|---|
  | `onMainClosed` antigo | "quitting with Electron 44 views", com o mesmo `TypeError ... 'isDestroyed'` |
  | fachada antiga | "between the panel closing…" |
  | sem os dois `arm()` | "last-resort quit guard" |
  | só sem o `arm()` do `close` | "last-resort quit guard" |
  | guarda ligada desde o início | "last-resort quit guard" |

- **Limpeza:**
  - nenhum `electron.exe` ficou aberto;
  - nenhum `profile-v-*` sobrou;
  - o `userData` e os `logs` ficaram no perfil de cada execução. A única escrita em `%APPDATA%` foi a da sonda inicial do `--require`, `%APPDATA%\v-probe`, apagada na hora.
  - A produção só recebeu GET da tela de login, em 9 execuções.

### Observações (não mudam o veredito)

- **`dismissBoot`** (`src/main.cjs:364`) ainda lê `view.webContents.isDestroyed()` direto. Hoje isso não é alcançável: a `WebContents` da abertura só fecha ali ou no `onMainClosed`, que zera `bootView` antes. Nenhuma das 229 execuções passou por esse ponto com a view destruída. Trocar por `liveContents(view)?.close()` seria só endurecimento.
- **Mac:** continua sendo emulação, com o Electron de Windows por baixo. A confirmação do ⌘Q nativo (`NSApp terminate:`) num Mac de verdade com o build novo segue pendente, como o autor já disse.
- **A caixa só some para o dono com builds novos** (Windows e Mac). A correção ainda está sem commit em `perf/desktop-mac-intel`.
