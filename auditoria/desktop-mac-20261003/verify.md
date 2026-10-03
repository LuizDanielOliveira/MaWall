# Verificação independente: MaWall para Mac + /baixar (03/10/2026)

Verificador só de leitura. Os únicos arquivos que escrevi são este relatório e os scripts e saídas da conferência, no scratchpad (`scratchpad/verify-mac/`). Não fiz commit, `git add`, push nem `pnpm install`. O Docker rodou sob o semáforo `r3-browser.lock` (rótulo `desktop-mac-verify`), com `--network none`, a imagem `node:22-bookworm@sha256:363e1587…2fad7` já baixada e o volume de cache montado **só leitura**. Não houve download novo de ferramenta: o rcodesign saiu do cache, conferido com o SHA-256 fixado. Os únicos bytes baixados foram os nossos próprios zips publicados no R2, lidos em fluxo direto para o hash, sem gravar em disco, porque a tarefa pede a conferência do SHA-256.

## Veredito: **VERDE**, com 3 correções de texto antes do commit

- Binários, assinaturas, R2, código do desktop e `npm test` do site: tudo verde.
- O que falta é texto: o README do app contradiz a página e a regra das 2 linhas. Nada no código nem nos zips precisa mudar.

## Correções obrigatórias (para o orquestrador)

1. **O README do app contradiz a página** (`MaWall-mac/restaurant-os/apps/desktop/README.md`, linhas 137 e 141):
   - O README diz para clicar em **OK**. A página diz "OK ou Concluído", e "Concluído" é o nome do botão no macOS 15.
   - O README diz "Não orientar ninguém … a rodar comandos no Terminal". A página manda rodar dois comandos no Terminal:
     - `xattr -dr com.apple.quarantine /Applications/MaWall.app`, no passo 4, "Se o Mac disser está danificado";
     - `shasum -a 256 …`, em "Como conferir no Mac".

   A decisão registrada do dono cita só "Abrir Mesmo Assim". O orquestrador precisa escolher um lado:
   - **Proposta:** alinhar o README à página.
     - Passo 3: "OK ou Concluído".
     - Novo passo de fallback, com o `xattr` restrito a `/Applications/MaWall.app`.
     - Trocar a frase da linha 141 por: "Nunca orientar a desligar o Gatekeeper (spctl, 'Qualquer lugar'); o único comando aceito é o xattr restrito ao MaWall".
   - **Alternativa:** tirar o passo 4 da página. Nesse caso, ajustar também os testes do site, que hoje exigem esse `xattr` exato.
2. **Regra das 2 linhas (dono): 4 itens de lista com 3 linhas a 390 px.** Confirmei lendo a captura `390-mac-light-pagina-inteira.png`.
   - **"O que muda em relação ao navegador":** 3 dos 4 itens têm 3 linhas.
     - "No Windows, imprime direto nas impressoras térmicas (ESC/POS) da cozinha, do bar e do caixa."
     - "No Windows, fica na bandeja ao fechar a janela. Para sair de verdade, use Sair do MaWall."
     - "No Mac, fechar a janela só a esconde: o MaWall segue no Dock. Para sair, use Command Q."
   - **"O que esta versão ainda não faz":** "No Mac, o painel ainda imprime pelo navegador. A impressão direta nas térmicas está em teste." (3 linhas)

   Os quatro foram escritos ou reescritos nesta onda. O `relatorio.json` do site mediu avisos, passos, dicas e botões (39 itens, todos com no máximo 2 linhas), mas **não mediu a `.dl-list`**.
   - **Textos que cabem**, a medir a 360 e 390 px:
     - "No Mac, fechar só esconde a janela. Para sair, use Command Q.";
     - "No Mac, o painel ainda imprime pelo navegador.";
     - "No Windows, imprime direto nas térmicas da cozinha, do bar e do caixa.";
     - "No Windows, fechar deixa o MaWall na bandeja. Para sair, use Sair do MaWall.".
   - **No teste de linhas da captura**, incluir `.dl-list li`.
3. **README desatualizado (pequeno):** a linha 11 ("Impressoras instaladas no Windows, escolhidas explicitamente…") ainda fala só do Windows. Proposta: "no Windows ou no Mac (fila do CUPS)".

## 1. Desktop (`MaWall-mac`, branch `feat/desktop-mac`, base 93533cfd)

- **Testes:**
  - `node --test test/*.test.cjs` com Node 22.23.3: **115/115**. Rodei eu.
  - `scripts/tests/gate-local-desktop-stage.test.mjs`: **3/3**.
  - O diff dos testes não remove nenhum `test(`. As linhas removidas são do harness (simulação com `platform`) e da asserção da descrição do pacote, trocada por ordem da tarefa.
- **Índice e arquivos:**
  - índice vazio (`git diff --cached` vazio);
  - nada alterado fora de `apps/desktop`;
  - `git diff --check` limpo;
  - nenhum CR nos arquivos novos ou alterados;
  - `dist/` ignorado pelo `.gitignore`.
- **Todo desvio do Mac está atrás de `MAC` (`process.platform === 'darwin'`) ou de um parâmetro com padrão do Windows.** Li o diff inteiro, linha a linha. No Windows o efeito é o mesmo:
  - **Chamadas só do Windows**, ainda feitas no Windows: `setAppUserModelId`, `setUserTasks` (`isPackaged && !MAC`), `setTitleBarOverlay`, `setOverlayIcon`, `settingsWindow.setMenu(null)`, `Menu.setApplicationMenu(null)`.
  - **`windowChrome(theme,'win32')`:** devolve o `{titleBarStyle:'hidden', titleBarOverlay}` de antes.
  - **Atalhos do Windows** (`ACCELERATORS.win32`): `Ctrl+R`, `Ctrl+=`, `Ctrl+-`, `Ctrl+0`, `F11`. Sem acelerador em "Dispositivos…" e "Sair". Um teste novo fixa isso.
  - **`requestsQuit`** do instalador: igual no Windows (`installerQuit = !MAC && …`).
  - **Notificação e bandeja:** padrões `notice = TRAY_NOTICE` e `openOnClick = true`.
  - **Impressão:** `PrintService` com `systemName = 'Windows'` por padrão; o transporte segue pelo spooler (o teste marca `transport: 'spooler'`).
  - **preload:** `platform: 'win32'`.
  - **`theme.css`:** byte a byte o `THEME_CSS` de antes (o `MAC_CSS` só é anexado no darwin).
  - **CSS das janelas:** `--ml-traffic-reserve` com o padrão 0px, então o padding é o mesmo.
  - **HTML:** ganhou `<span class="os-mac" hidden>Mac</span>`, invisível e fora da árvore de acessibilidade no Windows.
  - **Únicas mudanças de efeito no próximo build do Windows, ambas esperadas e documentadas no README:**
    - `version` 0.1.0-beta.4;
    - `description` "MaWall para Windows e Mac", que vira a FileDescription do instalador.

    O `app.asar` do Windows também passa a levar `mac.cjs`, `cups.cjs` e os `trayTemplate*.png`, sem uso.
- **`lp` seguro** (`src/cups.cjs`):
  - **Chamada:**
    - caminho fixo `/usr/bin/lp`;
    - `spawn(..., { shell: false, env: {PATH, LANG:'C', LC_ALL:'C'} })`;
    - argumentos separados: `-d <fila> -t "MaWall <uuid>" -o raw <arquivo absoluto>`.
  - **Validação antes de chamar:**
    - fila por `isCupsQueueName` (regra do CUPS, mais "não começa com `-`", até 127 caracteres);
    - `attemptId` por `/^[a-f0-9-]{36}$/`;
    - base64 canônico, até 256 KiB;
    - a lista de impressoras do Mac também filtra pela mesma regra.
  - **Arquivo temporário:** `mkdtemp` + `0600`/`wx`, apagado em todo desfecho.
  - **Resultado:** "enviado" só com saída 0 **e** o id `<fila>-<n>`; todo o resto vira "incerto"; nenhuma segunda tentativa.
- **Dependências:**
  - nenhuma dependência nova no `package.json`; `devDependencies` intactas (electron 44.4.4, electron-builder 26.16.1);
  - `src/mac.cjs`, `src/cups.cjs` e os scripts novos importam só `node:*`.
- **Versão e README:**
  - 0.1.0-beta.4 bate em `package.json`, `Info.plist`, `package.json` dentro do `app.asar` e `macos-release.json`;
  - o README tem a linha "Requer macOS 13 Ventura ou mais novo · chip Apple ou Intel.";
  - as divergências estão nas correções 1 e 3.
- **Notas, sem bloqueio:**
  - no Mac, o `before-input-event` também aceita as variantes com Control (`Ctrl+R`, `Ctrl+=`, `F5`, `F11`) além das de ⌘: duplicado e inofensivo;
  - o painel (`apps/web/src/lib/desktop-bridge.ts`) só aceita `win32`, então no Mac imprime pelo navegador; está declarado no README e na página.

## 2. Zips (`apps/desktop/dist`), conferidos no Docker por um verificador próprio

Scripts: `scratchpad/verify-mac/inside.sh`, `macverify.py` e `zipcheck.py`. O `macverify.py` é independente: Python puro e nenhum código do `package-mac.mjs`.

| | arm64 | x64 |
|---|---|---|
| SHA-256 local | `054b260b…f9972f` = manifesto | `f251e781…40b40b6` = manifesto |
| Zip | 603 entradas (321 pastas, 268 arquivos, 14 links), `create_system` 3 (Unix) em todas, raiz única `MaWall.app/`, sem `__MACOSX`/`.DS_Store`, sem `..`, sem duplicata; `unzip -t` sem erro | idem |
| Estrutura | `Contents/{Info.plist, PkgInfo, MacOS/MaWall (0755), Resources/app.asar, _CodeSignature/CodeResources}`; `Frameworks/` com Electron Framework, Mantle, ReactiveObjC e Squirrel `.framework`, mais os 4 `MaWall Helper*.app` | idem |
| Links simbólicos | 14, todos resolvem dentro do app (`find -xtype l` vazio); `Versions/Current -> A` e os atalhos da raiz de cada framework | idem |
| `Info.plist` | `CFBundleIdentifier` com.mawall.desktop, `CFBundleExecutable` MaWall, versão 0.1.0-beta.4, **`LSMinimumSystemVersion` 13.0**, categoria business, `icon.icns` | idem |
| Arquitetura | 13 Mach-O, todos fatia única `arm64` (`file -b`: "Mach-O 64-bit arm64 …") | 13 Mach-O, todos `x86_64` |
| `minos` (`LC_BUILD_VERSION`) | **13.0.0** nos 13 binários (SDK 26.5): coerente com o `LSMinimumSystemVersion` 13.0 e com a página | idem |
| Assinatura ad-hoc | 13/13 com flags `0x2` (ADHOC), sem hardened runtime, CodeDirectory v0x20400 sha256, página 4096, CMS vazio de 8 bytes, `execSegFlags` MAIN_BINARY nos executáveis | idem |
| Recálculo próprio | 0 página com hash errado; slots 2/4/5/6/7 batem com os blobs; slot 1 = SHA-256 do `Info.plist` e slot 3 = SHA-256 do `CodeResources` em cada bundle; `files2` conferido entrada a entrada (`hash2`, destino de link, `cdhash` do código aninhado); **selo completo** no app e nos 8 bundles aninhados (nenhum arquivo fora); nenhum executável sem +x; nada gravável por outros | idem |
| Identificadores | com.mawall.desktop, `.helper`, `.helper.GPU`, `.helper.Renderer`, `.helper.Plugin`, com.github.Electron.framework, com.electron.mantle, com.electron.reactive, com.github.Squirrel, chrome_crashpad_handler, libffmpeg, libvk_swiftshader, ShipIt | idem |
| `ElectronAsarIntegrity` | `db07a92e…76d59c` = SHA-256 do cabeçalho do `app.asar`, recalculado | idem |
| Conteúdo do asar | 40 arquivos; `src/mac.cjs` e `src/cups.cjs` presentes; `assets/trayTemplate.png` e `@2x` presentes; `icon-mac.png` fora (como configurado) | idem |
| Fuses | fio `000011011`: `runAsNode` 0, `NODE_OPTIONS` 0, inspect 0, integridade do asar 1, `onlyLoadAppFromAsar` 1 (= `package.json`) | idem |
| `rcodesign verify` 0.29.0 | sai com 1 e **só** com "CMS error: missing further values (at position 0)", o bug conhecido com CMS vazio, que o próprio rcodesign avisa ("known to be buggy"); `verify` de bundle não existe nessa versão | idem |

Leitura: o Mac não deve chamar o app de "danificado" por assinatura. A prova final continua sendo `codesign --verify --deep --strict` e o Gatekeeper num Mac real (pendência abaixo).

## 3. R2

Bytes lidos em fluxo, sem gravar em disco:

| Objeto | Status | Bytes | SHA-256 | Cabeçalhos |
|---|---|---|---|---|
| `macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-arm64.zip` | 200 | 130100374 | `054b260b…f9972f` = manifesto | `application/zip`, `public, max-age=31536000, immutable`, `attachment; filename="…arm64.zip"` |
| `macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-x64.zip` | 200 | 135709801 | `f251e781…40b40b6` = manifesto | idem |
| `macos/latest.json` | 200 | 833 | `d12e24e9…62801f` | `application/json; charset=utf-8`, `no-cache`; **byte a byte igual** a `dist/macos-release.json` (`version` 0.1.0-beta.4, `minimumSystemVersion` "13.0", `signed` false, `adhoc` true, `publishedAt` 2026-10-03T18:39:12.402Z, URLs, bytes e SHA dos dois) |
| Windows `MaWall-0.1.0-beta.3-windows-x64-setup.exe` (HEAD) | 200 | 120356773 | — | — |

## 4. Site (`siteMaWall`, ramo `claude/baixar-mac`)

- **`npm test`** (build + 53 testes): **53/53**, sem o diagnóstico de fatos provisórios.
  - Rodei numa **cópia** do site no scratchpad, com junção para o esbuild 0.28.1 do `MaWall/restaurant-os`, para não tocar nos `index.html`/`site.min.*` do repositório.
  - No repositório real, `node --test tests/site-contract.test.mjs` também dá 53/53, e o `git status` ficou igual.
- **Fatos: página = `baixar.json` = `dist/macos-release.json` = R2**, conferido por script.
  - Nome, URL, bytes, SHA-256, versão, `publishedAt` e `signed: false` iguais nas duas arquiteturas.
  - A página tem os nomes, os SHA em minúsculas, os bytes ("130.100.374" e "135.709.801"), "130 MB"/"136 MB" (MB decimais, como o Finder) e "Versão 0.1.0-beta.4 · publicada em 3 de outubro de 2026".
  - Os redirecionamentos `/baixar/mac/{apple,intel}` e `/{apple,intel}/0.1.0-beta.4` apontam para as URLs reais.
  - Nenhum `r2.dev` no HTML; nenhum SHA de zeros.
  - O Windows segue 0.1.0-beta.3, sem mudança de fatos.
- **macOS 13:**
  - a linha "Requer macOS 13 Ventura ou mais novo · chip Apple ou Intel" está no botão, ligada por `aria-describedby`;
  - o cartão diz "macOS 13 ou mais novo" e os Requisitos dizem "macOS 13 Ventura ou mais novo";
  - o aviso de Mac antigo usa `< 13`.
- **CSP:**
  - nenhum `<script>` inline nem `on*=`; o único script é `/assets/js/baixar.js` (`defer`);
  - imagens e fontes locais; nenhum `url()` externo no CSS;
  - a CSP do `vercel.json` não mudou (o diff só acrescenta redirecionamentos);
  - `baixar.js` sem `fetch`, `XHR`, `storage`, `innerHTML` ou `eval`;
  - os únicos bloqueios no log da captura são scripts do antivírus Kaspersky injetados nesta máquina.
- **Marcas:**
  - os 7 SVGs (`os-windows`, `os-mac`, `mac-instalar`, `mac-passo-1..4`) são desenhos próprios: monitor, notebook, Finder, Ajustes e Terminal genéricos;
  - não há logo da Apple nem da Microsoft (as ocorrências de "Apple" são só o comentário "sem a marca da Apple").
- **Capturas** (li `390-mac-light`, `390-mac-dark`, `390-windows-light`, `390-iphone-light`, `390-mac-light-depois-do-clique`, `1280-mac-light`, `1280-mac-light-depois-do-clique`, os recortes de página inteira `390-mac-light`, `1280-mac-dark` e `390-sem-javascript`):
  - **Escolha do computador:**
    - as duas plataformas aparecem com imagem: cartões "Windows / Windows 10 e 11" e "Mac / macOS 13 ou mais novo";
    - o escolhido tem borda e visto, e mostra "Este computador";
    - claro e escuro estão corretos.
  - **Downloads:**
    - Mac: dois botões (chip Apple em destaque, Intel contornado), cada um com 2 linhas;
    - Windows: "Baixar para Windows".
  - **Guia do Mac:** claro, em 4 passos ilustrados.
    - arrastar para Aplicativos;
    - OK ou Concluído, nunca Mover para o Lixo;
    - Ajustes do Sistema › Privacidade e Segurança › "Abrir Mesmo Assim";
    - fallback "está danificado" com o `xattr`.

    Também tem Requisitos e "Conferir o arquivo" com os SHA reais, o botão Copiar e o `shasum`.
  - **Comportamento por dispositivo:**
    - iPhone mostra "Instale no computador do restaurante" com "Enviar o link";
    - sem JavaScript, as duas seções aparecem uma depois da outra.
  - **Avisos:** o aviso do clique ("O download começa em instantes…") tem 2 linhas.
  - **Transbordo horizontal:** 0 em todos os estados.
  - **Única falha visual:** os itens de lista da correção 2.

## Pendências que só um Mac real fecha (não bloqueiam o commit)

- **Gatekeeper no M1 do dono:**
  - abrir o zip pelo Safari (o Utilitário de Arquivo precisa recriar os 14 links);
  - conferir o aviso, "Abrir Mesmo Assim" e `codesign --verify --deep --strict`;
  - se aparecer "danificado", confirmar que o `xattr` resolve.
- **Mac Intel** com macOS 13 ou mais novo.
- **Itens do relatório do port:**
  - impressão RAW pelo CUPS;
  - posição dos botões do sistema;
  - ícones da barra de menus e do Dock;
  - notificação do primeiro fechar;
  - logout com impressão em andamento.

## Notas sem bloqueio

- **Reprodutibilidade do build:** o `package-mac.mjs` instala `electron-builder@26.16.1` e `electron@44.4.4` no contêiner com `npm install --no-save`, sem lockfile. As 283 dependências transitivas não ficam fixadas entre builds. Vale fixar com um lockfile antes do próximo build.
- **Download fora da lista no build 1:** o `icons-bundle` do electron-builder, fora da lista aprovada, já está declarado no `build.md`. Não entrou nos zips publicados (build 3).
- **Caminho do instalador do Windows:** continua na raiz do R2 (`/MaWall-0.1.0-beta.3-windows-x64-setup.exe`), formato antigo. Funciona (HEAD 200).

## Correções do orquestrador (03/10, retomada depois das quedas de energia)

A rodada anterior caiu duas vezes com a energia. Antes de mexer, conferi o disco: o README do app e os 4 itens da página já estavam editados; o teste do site, não. Nada foi refeito às cegas nem revertido. Não houve trabalho de Docker nesta rodada (só texto, teste e navegador), então o Docker não foi consultado.

### 1. README do app (`MaWall-mac/restaurant-os/apps/desktop/README.md`): alinhado à página

Já estava no disco; conferi linha a linha contra a página.

- **Passo 3:** "clique em **OK** ou **Concluído** (o nome do botão no macOS 15), nunca em 'Mover para o Lixo'", igual ao passo 2 da página.
- **Passo 5, novo:** só se aparecer "está danificado", o `xattr -dr com.apple.quarantine /Applications/MaWall.app`, igual ao passo 4 da página.
- **A regra trocada:** "Nunca orientar ninguém a desligar o Gatekeeper (`spctl --master-disable`, 'Qualquer lugar') nem a usar `sudo`. O único comando aceito é o `xattr` do passo 5, restrito a `/Applications/MaWall.app`. O `shasum -a 256` só confere o arquivo baixado."
- **Linha 11:** "Impressoras instaladas no Windows ou no Mac (fila do CUPS)".
- **Arquivo:** sem CR; `git diff --check` limpo; nada alterado fora de `apps/desktop`.

### 2. Página /baixar: todo item de lista em até 2 linhas a 360 e 390 px

A medição nova achou mais 2 itens com 3 linhas a 360 px que a captura de 390 px não mostrava: um item antigo do cartão e um item novo da lista do Mac. Também encurtei 2 textos propostos pelo verificador que cabiam com folga de 1 caractere.

| Lista | Antes | Agora | Linhas 360/390 |
|---|---|---|---|
| O que muda | No Windows, imprime direto nas impressoras térmicas (ESC/POS) da cozinha, do bar e do caixa. | No Windows, imprime direto nas térmicas da cozinha, bar e caixa. | 2/2 |
| O que muda | No Windows, fica na bandeja ao fechar a janela. Para sair de verdade, use Sair do MaWall. | No Windows, fechar só leva à bandeja. Para sair, use Sair do MaWall. | 2/2 |
| O que muda | No Mac, fechar a janela só a esconde: o MaWall segue no Dock. Para sair, use Command Q. | No Mac, fechar só esconde a janela. Para sair, use Command Q. | 2/2 |
| Ainda não faz | No Mac, o painel ainda imprime pelo navegador. A impressão direta nas térmicas está em teste. | No Mac, o painel ainda imprime pelo navegador. | 2/2 |
| Ainda não faz | A impressão ainda está sendo validada com impressoras reais. Confira sempre o papel. (3 linhas a 360) | A impressão ainda está em teste nas térmicas. Confira sempre o papel. | 2/2 |
| Já usa o MaWall para Mac? | Baixe a versão nova e arraste para Aplicativos. Quando o Mac perguntar, escolha Substituir. (3 linhas a 360) | Baixe a versão nova, arraste para Aplicativos e escolha Substituir. | 2/2 |

- **Teste novo** (`tests/site-contract.test.mjs`): "baixar: cada item das listas cabe em duas linhas a 360-390 px".
  - Cobre as duas `.dl-list` e a lista de atualização do Mac (12 itens).
  - Quebra o texto por palavra inteira a 37 caracteres por linha. É o teto medido no cartão mais estreito a 360 px: ali cabem 38 a 40 caracteres, mas "Impressão ainda em teste com impressoras" (40) já desce de linha.
  - Contar só o total de caracteres não serve: no mesmo cartão, dois textos de 71 caracteres davam 2 e 3 linhas.
  - O próprio teste confere que a régua reprova 4 textos que o navegador mostrou com 3 linhas.
- **Captura:** o script agora fica em `auditoria/desktop-mac-20261003/capture-baixar.mjs`.
  - Mede `.dl-list li`, `.dl-updates > li` e os passos do Windows, além do que já media.
  - Grava em `relatorio.json` as linhas reais de cada item de lista, palavra por palavra (`listRows`).
- **Resultado da captura** (`site-shots/`: as 21 capturas e o `relatorio.json` refeitos às 19:32 UTC):
  - 15 itens de lista, **0 com mais de 2 linhas** a 360 e a 390 px, inclusive a lista de atualização do Windows;
  - transbordo horizontal 0 nos 9 estados;
  - 11 registros no console, todos scripts do Kaspersky barrados pela CSP.

  Conferi as listas nos recortes de `390-mac-light` e `390-mac-dark` (página inteira).
- **Trava `r3-browser.lock`:** tomada e devolvida 6 vezes, entre 19:28:07 e 19:32:56 UTC (rótulo `desktop-mac-textos`): 3 sondas e 3 capturas. Valem as da última captura.
- **Testes:**
  - `npm test` (build + testes) numa cópia do site com junção para o esbuild 0.28.1: **54/54**;
  - no repositório real, `node --test tests/site-contract.test.mjs`: **54/54**, com `git status` igual antes e depois;
  - `git diff --check` limpo; `baixar.html` e o teste sem CR.

### 3. Testes do desktop

- `node --test test/*.test.cjs` com Node 22.23.3: **115/115**.
- `scripts/tests/gate-local-desktop-stage.test.mjs`: **3/3**.

### O que falta

- **Decisão do dono: os 4 passos de instalação do Windows.** Têm 3 a 5 linhas a 360 e 390 px, e o texto é o mesmo do HEAD, sem mudança nesta onda: "O arquivo … vai para a pasta Downloads…", "Esta versão piloto ainda não tem assinatura digital…", "Antes de abrir, confira…", "O MaWall instala sozinho…". São parágrafos de instrução, não avisos. Se a regra das 2 linhas valer também para eles, é uma reescrita do guia do Windows, em rodada própria.
- **Commit e PR:** `MaWall-mac` (`feat/desktop-mac`) e `siteMaWall` (`claude/baixar-mac`) estão sem commit. O site entra no ar quando o `claude/baixar-mac` for mesclado e a Vercel publicar.
- **Mac real:** as pendências de Gatekeeper, Intel e impressão pelo CUPS listadas acima.
- **Nota:** fixar as dependências do `package-mac.mjs` com um lockfile antes do próximo build do Mac.
