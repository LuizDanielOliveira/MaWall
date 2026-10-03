# MaWall Desktop no Mac: porte (03/10/2026)

Worktree `C:/Users/Luiz/Documents/GitHub/MaWall-mac`, branch `feat/desktop-mac` (de `origin/main` 93533cfd). Nada foi adicionado ao índice, commitado ou enviado; nenhum `pnpm install`. O worktree estava limpo no início desta rodada: a rodada interrompida não deixou edição parcial.

Requer macOS 13 Ventura ou mais novo · chip Apple ou Intel.

## Resultado

- **115/115 testes** do app desktop (86 de antes + 29 novos), Node 22.23.3, `node --test test/*.test.cjs`.
- **22/22 mutações mortas**: cada desvio do Mac foi quebrado de propósito, um por vez, e pelo menos um teste reprovou em todos (tabela abaixo).
- **Config do electron-builder válida** pelo validador do próprio electron-builder 26.16.1 (`validateConfiguration`, lido do `node_modules` do checkout principal, só leitura).
- **Windows**: todo desvio está atrás de `MAC` (`process.platform === 'darwin'`). Os 85 testes do Windows passam sem mudança de asserção. A exceção é a descrição do pacote, trocada por ordem da tarefa. Um teste novo fixa o caminho do Windows: AppUserModelID, lista de atalhos, sem menu de aplicativo, atalhos do menu MaWall ⌄, texto do Sobre e transporte pelo spooler.

## Arquivos

Novos:

| Arquivo | O que é |
|---|---|
| `src/mac.cjs` (97 linhas) | Menu do aplicativo (MaWall, Editar, Visualizar, Janela), menu do Dock, aviso do primeiro fechar, atalhos ⌘, nome do sistema ("Mac"/"Windows"). Funções puras. |
| `src/cups.cjs` (104 linhas) | Envio RAW pelo `lp`: validação do nome da fila, arquivo temporário, leitura do resultado. |
| `scripts/render-mac-assets.mjs` (265 linhas) | Desenha `icon-mac.png` e `trayTemplate*.png` a partir da geometria da marca, só com Node (rasterizador + PNG mínimo), sem dependência nova. Repetir a execução gera arquivos idênticos byte a byte (conferido). |
| `assets/icon-mac.png` | 1024 px, a arte de `icon.svg` no corpo de 824 px da grade do macOS; 19.553 B; sha256 `0524d3ba…fea9e6`. Fora do `app.asar` (`!assets/icon-mac.png`); o electron-builder gera o `.icns`. |
| `assets/trayTemplate.png` / `@2x` | 16 / 32 px, só preto + alfa (imagem modelo); 266 / 377 B; sha256 `5213ec96…01c042` / `11281d47…290806`. |
| `test/cups.test.cjs`, `test/mac.test.cjs` | 7 + 7 testes. |

Alterados (19 arquivos, +712 / −90):

| Arquivo | Mudança |
|---|---|
| `src/main.cjs` | `MAC`/`SYSTEM`/`KEYS`; `setAppUserModelId` e `setUserTasks` só no Windows; moldura por `windowChrome()`; sem `setTitleBarOverlay`/`setOverlayIcon`/`setMenu` no Mac; menu do aplicativo e do Dock (`installMacMenus`); fechar esconde mesmo sem ícone na barra de menus e sai da tela cheia antes; `activate` do Dock; `powerMonitor` `shutdown` → sai sem perguntas (`onSystemShutdown`); "!" no Dock; `lp` + filtro de filas CUPS; `--mawall-quit=installer` ignorado no Mac; textos "Mac". |
| `src/chrome.cjs` | `TRAFFIC_LIGHTS` {14, 13}, `TRAFFIC_RESERVE` 76, `MAC_CSS`, `windowChrome(theme, platform)`, `themeCss(theme, platform)`, `menuAnchor({ platform })`. `THEME_CSS` intacto. |
| `src/local-protocol.cjs` | Repassa `platform` ao `theme.css`. |
| `src/tray.cjs` | `createTray({ openOnClick = true })`, `notifyStillRunning({ notice = TRAY_NOTICE })`; os padrões mantêm o Windows. |
| `src/printing.cjs` | `systemName = 'Windows'` só na mensagem "não está instalada no …". |
| `src/preload.cjs` | `platform: 'darwin'` no Mac (era sempre `'win32'`). |
| `src/ui/titlebar.css`, `local.css` | Reserva à esquerda `var(--ml-traffic-reserve, 0px)`: 0 no Windows. |
| `src/ui/titlebar.js`, `settings.js`, `unavailable.js` | `SYSTEM` lido de `--ml-os` no `theme.css` e, sem ele, "Windows"; todas as mensagens usam `${SYSTEM}`. |
| `src/ui/settings.html`, `unavailable.html` | `<span class="os-win">Windows</span><span class="os-mac" hidden>Mac</span>`: troca sem piscar, só com CSS. |
| `package.json` | 0.1.0-beta.4, "MaWall para Windows e Mac", `package:mac:dir`, bloco `mac`, `!assets/icon-mac.png`. |
| `README.md` | Seção "Mac (0.1.0-beta.4)": o que funciona, impressão, o que não foi validado, como gerar, como instalar sem assinatura; nota de versões (Windows publicado segue 0.1.0-beta.3). |
| testes | `main.test.cjs` (simulação com `platform`, APIs só do Windows que lançam erro **e** ficam registradas no Mac, `app.dock`, `powerMonitor`; 8 testes), `local-pages.test.cjs` (+4), `package.test.cjs` (+2, descrição), `preload.test.cjs` (+1). |

## Decisões

1. **Moldura**: `titleBarStyle: 'hiddenInset'` + `trafficLightPosition {x: 14, y: 13}`. Com botões de 14 px, a margem de 13 px os centra na barra de 40 px. Os 76 px reservados à esquerda põem a face do botão MaWall a 16 px do botão verde. O menu MaWall ⌄ ancora em x = 84 (F10) e, pelo clique, na posição da face. Em tela cheia a barra some e a âncora volta a x = 8.
2. **Mac nas páginas locais pelo `theme.css`**, não por IPC novo: o processo principal anexa `MAC_CSS` (`--ml-os: mac`, reservas, `.os-win`/`.os-mac`). Os scripts leem `--ml-os` (a folha carrega antes de scripts `defer`), e o HTML troca o nome do sistema só com CSS, sem piscar. No Windows a folha é idêntica byte a byte (teste).
3. **Zoom pelo zoom do MaWall, não pelos papéis zoomIn/zoomOut**: os papéis agiriam na view com foco (a barra fica travada em 100%), sem o limite de 58% a 173% e sem a porcentagem na barra. Editar usa os papéis nativos (undo/redo/cut/copy/paste/selectAll), a única forma de ⌘C/⌘V chegarem ao painel. Tela cheia usa o papel `togglefullscreen`; Janela usa `role: 'window'`, para o macOS listar as janelas. ⌘+ também amplia, por um item oculto com `Cmd+Plus`.
4. **Fechar no Mac**: esconde sempre, mesmo sem ícone na barra de menus, porque o Dock traz a janela de volta; no Windows, sem bandeja, continua saindo. A notificação do primeiro fechar no Mac é própria e cabe em 2 linhas: "Fechar só esconde a janela: ele segue no Dock e conectado. Para sair, use ⌘Q." (78 caracteres).
5. **Sair**: ⌘Q, o Dock e "Sair do MaWall" chamam `app.quit()` → o mesmo `before-quit` (pergunta da impressão, depois `beforeunload` do painel). Para o desligamento, `powerMonitor` `shutdown` liga `sessionEnded`/`quitting` e sai sem pergunta, nas duas ordens (aviso antes da pergunta, ou pergunta já na tela).
6. **Barra de menus**: no Mac o clique só abre o menu (convenção); `createTray(openOnClick: false)`.
7. **Impressão**: `/usr/bin/lp -d <fila> -t "MaWall <tentativa>" -o raw <arquivo>`, `shell: false`, `env` fixo `{PATH, LANG=C, LC_ALL=C}` (sem `HOME`, então `~/.cups/lpoptions` não altera o envio RAW). Arquivo em `mkdtemp`, 0600, `wx`, apagado em todo desfecho. "Enviado" exige saída 0 **e** o id `<fila>-<n>`. A busca é pelo id, e não pela frase, porque o CUPS pode responder em português. O resto vira incerto: código ≠ 0, falta do id, 20 s sem resposta (o processo é encerrado), mais de 2 KB de saída, erro ao iniciar, entrada inválida. Não há segunda tentativa. A regra da fila segue a do CUPS (sem espaço, `/`, `\`, `#`, aspas, `?`, controle, até 127) mais "não começa com `-`", e filas fora dela nem aparecem na lista. Gaveta: mesmo caminho, inalterado (manual e com confirmação).
8. **Painel × impressão nativa no Mac**: a ponte declara `platform: 'darwin'` com honestidade. O painel em produção (`apps/web/src/lib/desktop-bridge.ts`) só aceita `"win32"`, então no Mac o painel imprime como no navegador até isso mudar. Dispositivos (folha de teste e gaveta) funciona pelo IPC local. **Pendência fora deste escopo**: aceitar `"darwin"` em `desktop-bridge.ts` e no teste `desktop-bridge.test.mjs`, só depois da validação física no Mac. Não mexi em `apps/web` porque isso muda produção.
9. **electron-builder**: `mac.target` = `dir` (arm64, x64); `identity: null`, `hardenedRuntime: false`, `gatekeeperAssess: false`, `category` business, `icon` `assets/icon-mac.png`, `artifactName` `MaWall-${version}-macos-${arch}.${ext}`, `extendInfo.LSMinimumSystemVersion` "13.0" (aplicado por último no `Info.plist`, `macPackager.js` 26.16.1). Os `electronFuses` seguem sem `resetAdHocDarwinSignature`, que chamaria o `codesign` (só existe no macOS) e quebraria o build no Linux; a assinatura ad-hoc vem depois, do `rcodesign`.
10. **Versão/descrição**: 0.1.0-beta.4 e "MaWall para Windows e Mac". O próximo instalador do Windows terá essa FileDescription e a versão beta.4; o publicado segue beta.3 (README). Os PNGs novos (~650 B) e `mac.cjs`/`cups.cjs` também entram no `app.asar` do Windows, sem uso lá.

## Testes (rabos)

```
$ node --test test/*.test.cjs          # apps/desktop, Node 22.23.3
1..115
# tests 115
# suites 0
# pass 115
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1516.8436
```

Por arquivo: chrome 8, **cups 7**, local-pages 7 (+4), **mac 7**, main 39 (+8), package 8 (+2), preload 6 (+1), printing 11, release 2, security 11, spooler 4, visual-language 1, window-state 4.

```
$ node --test scripts/tests/gate-local-desktop-stage.test.mjs   # restaurant-os
1..3
# tests 3
# pass 3
# fail 0
```

Mutações (um desvio quebrado por vez; o arquivo sempre restaurado):

```
KILLED  (7 failing) src/main.cjs: if (!MAC) app.setAppUserModelId
KILLED  (1 failing) src/main.cjs: if (!tray && !MAC) {
KILLED  (1 failing) src/main.cjs: const installerQuit = (argv) => !MAC && requestsQuit(argv);
KILLED  (1 failing) src/main.cjs: if (!MAC) mainWindow.setTitleBarOverlay
KILLED  (2 failing) src/main.cjs: if (MAC) app.on('activate'
KILLED  (1 failing) src/main.cjs: try { require('electron').powerMonitor.on('shutdown', onSystemShutdown
KILLED  (1 failing) src/main.cjs: if (MAC && mainWindow.isFullScreen()) {
KILLED  (1 failing) src/main.cjs: submitRaw: MAC ? createCupsSubmitter() :
KILLED  (1 failing) src/main.cjs: if (MAC) return contents.getPrintersAsync().then
KILLED  (1 failing) src/main.cjs: try { app.dock?.setBadge(show ? '!' : ''); }
KILLED  src/main.cjs: if (app.isPackaged && !MAC) {          (a 1ª rodada deixou viva; a simulação passou a registrar chamadas só do Windows dentro de try/catch)
KILLED  (1 failing) src/main.cjs: if (!MAC) settingsWindow.setMenu(null);
KILLED  (1 failing) src/main.cjs: getTheme: () => theme, platform: process.platform }));
KILLED  (2 failing) src/mac.cjs: { label: 'Copiar', role: 'copy' },
KILLED  (1 failing) src/cups.cjs: '-o', 'raw', file]
KILLED  (1 failing) src/cups.cjs: code === 0 && acceptedJob(stdout, printerName)
KILLED  (2 failing) src/cups.cjs: cleanup();\n      resolve({ status });
KILLED  (3 failing) src/cups.cjs: /^(?!-)[^
KILLED  (1 failing) src/preload.cjs: process.platform === 'darwin' ? 'darwin' : 'win32'
KILLED  (2 failing) src/ui/titlebar.js: === 'mac' ? 'Mac' : 'Windows'
KILLED  (2 failing) src/ui/unavailable.js: === 'mac' ? 'Mac' : 'Windows'
KILLED  (2 failing) src/ui/settings.js: === 'mac' ? 'Mac' : 'Windows'
survived: 0
```

Config: `validateConfiguration(pkg.build)` do app-builder-lib 26.16.1 → `config valid`.

## Não validado (precisa de um Mac)

- Impressão térmica pelo CUPS com `-o raw`: algumas filas com driver recusam RAW. Faltam acentos, largura, corte, gaveta e fila parada.
- Posição real dos botões do sistema sobre a `WebContentsView` da barra, arrastar e duplo clique.
- Ícone da barra de menus e do Dock, menu do Dock, "!" no Dock.
- Notificação do primeiro fechar: o macOS pode não mostrá-la para um app sem assinatura.
- Ordem real de `shutdown` × pedido de saída do macOS no logout. Limite conhecido: a pergunta de alterações não salvas é síncrona (precisa ser, para o `preventDefault`); se já estiver na tela, ela segura o logout até a resposta.
- O build em si (`package:mac:dir` no Docker `node:22-bookworm`, `rcodesign`, zip) é da onda de build. O README descreve os passos e cita "o script Docker do build do Mac (em `scripts/`)" sem nome de arquivo, porque ele ainda não existia no worktree quando escrevi; ajustar o nome no README quando ele entrar.

## Notas para o orquestrador

- Na verificação de espaços, rodei `git add -N` (intent-to-add) por engano. Desfiz na hora com `git reset -q -- <8 arquivos novos>`. O índice voltou a ficar vazio (`git diff --cached` sem nada) e os arquivos novos continuam fora do índice (`??`).
- Uma pasta `scripts/site-shots` apareceu e sumiu em `apps/desktop/scripts` durante a rodada; não é minha (provável agente do site). O `visual-language.test.cjs` varre `scripts/` inteiro: se ela voltar com CSS de degradê, esse teste reprova.
