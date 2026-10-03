# /baixar para Windows e Mac (siteMaWall) — 03/10/2026

Repositório `C:/Users/Luiz/Documents/GitHub/siteMaWall`, ramo `claude/baixar-mac` criado de `origin/main` (2d46d8b). **Nada commitado.** Fins de linha LF em todos os arquivos tocados.

## O que mudou

| Arquivo | Mudança |
| --- | --- |
| `baixar.html` | Título "Baixar o MaWall para Windows e Mac"; h1 "MaWall para Windows e Mac"; escolha do computador com dois cartões ilustrados; uma seção por computador (`#windows`, `#mac`); bloco comum "O que muda" / "O que esta versão ainda não faz". `noindex` mantido. |
| `assets/img/baixar/*.svg` (7, 19 KB no total) | Desenhos próprios, sem marca da Apple nem da Microsoft: `os-windows.svg` (monitor, barra de tarefas centrada, janela de quatro painéis com botões à direita), `os-mac.svg` (notebook com o recorte da câmera, barra de menus, janela com os três botões à esquerda, Dock), `mac-instalar.svg` (Finder, arrastar para Aplicativos), `mac-passo-1..4.svg`. Cada um segue o tema por `@media (prefers-color-scheme:dark)` interno (conferido nas capturas escuras). |
| `assets/css/baixar.css` | Cartões de escolha (o escolhido ganha borda de 2 px na cor do texto e um visto; nunca o vermelho da marca), botões de duas linhas do Mac (`--stack`, `--outline` do mesmo tamanho do principal), passos ilustrados do Mac (número na linha do título), avisos em um parágrafo com o título em linha. Sem degradê, máscara, sombra; movimento só no bloco permitido. |
| `assets/js/baixar.js` | `classify` ganhou `kind: "mac"` (aviso `old` para macOS < 13 pelos Client Hints do Chrome ou UA 10.14-); `panelFor(hash, kind)` (`#mac`/`#windows` mandam; celular e Linux começam pelo Windows); abas ARIA (tablist/tab/tabpanel, setas, Home/End, `replaceState`, `hashchange`); etiqueta "Este computador"; `findSha` compara com os dois .zip e diz qual conferiu. Sem rede nem armazenamento. |
| `baixar.json` | **schema 2**: `{ schema: 2, windows: {…a entrada de hoje, sem o schema}, macos: { arm64: {…}, x64: {…} } }`. Mac com **fatos provisórios** (ver abaixo). |
| `scripts/release.mjs` (novo) | Núcleo: valida, renderiza os 12 blocos `release:*`, aplica redirecionamentos e grava o JSON. CLI `--windows <release-manifest.json>` e/ou `--macos <macos-release.json>`; a plataforma ausente fica como está. |
| `scripts/release-windows.mjs` | Virou atalho (`--manifest` = `release.mjs --windows`) e reexporta o núcleo; o README do app ainda cita esse nome. |
| `vercel.json` | `/baixar/mac/apple` e `/baixar/mac/intel` (307). As versões do Mac ganham endereço fixo só com fatos reais. |
| `tests/site-contract.test.mjs` | Seção (g) reescrita para a verdade nova, sem tirar asserção: 12 testes da /baixar (eram 8); total do arquivo 53. |
| `README.md` | Seção /baixar para Windows e Mac, formas aceitas do `macos-release.json`, aviso do provisório. |

### HTML = JSON

Os fatos continuam gerados, não escritos à mão: os blocos `<!-- release:NOME -->` de `baixar.html` saem de `renderRelease(baixar.json)`, e o teste exige que cada bloco seja igual ao renderizado e que `applyRelease` repetido não mude HTML, `vercel.json` nem `baixar.json`. Também exige que todo `href="/baixar/…"` da página tenha redirecionamento (exceto os endereços de versão do Mac enquanto provisório).

## Mac: o que a página diz

- Dois botões: **Mac com chip Apple** (principal, "M1, M2, M3… · N MB") e **Mac com Intel** ("Processador Intel · N MB"). Dica: "Não sabe? Menu Apple › Sobre este Mac › Chip. / Se lá aparecer “Processador” com Intel, é Intel."
- "Requer macOS 13 Ventura ou mais novo · chip Apple ou Intel" (linha fixa, ligada ao botão por `aria-describedby`).
- Primeira vez no Mac, 4 passos ilustrados: arrastar para Aplicativos; "No aviso, clique em OK ou Concluído, nunca em Mover para o Lixo."; "Ajustes do Sistema › Privacidade e Segurança › “Abrir Mesmo Assim”."; "Se o Mac disser “está danificado”": `xattr -dr com.apple.quarantine /Applications/MaWall.app` com botão de copiar, restrito ao MaWall baixado daqui.
- Conferir: SHA-256 de cada .zip em minúsculas (como o `shasum` escreve), `shasum -a 256 ~/Downloads/<arquivo>` com copiar, aviso de que o Safari pode abrir o .zip sozinho e tirá-lo de Downloads, campo que diz qual dos dois conferiu.
- Comum: "No Mac, fechar a janela só a esconde: o MaWall segue no Dock. Para sair, use Command Q." e "No Mac, o painel ainda imprime pelo navegador. A impressão direta nas térmicas está em teste." (as duas frases vêm do README da onda do app, em andamento no worktree MaWall-mac).
- Testes proíbem `spctl`, `master-disable`, `sudo`, "desativar o Gatekeeper", "Qualquer lugar", e exigem que o único `xattr` seja exatamente o comando acima.

## Windows

Conteúdo de hoje mantido: versão 0.1.0-beta.3, SHA-256 em maiúsculas, `Get-FileHash`, os três passos com a orientação do SmartScreen ("Editor desconhecido", "Em dúvida, não abra", "não crie exceção"), requisitos e atualização. Mudança única: os **avisos** (download começou, 32 bits, ARM, Windows antigo, piloto, não confere) foram encurtados para caber em duas linhas a 360-390 px (regra do dono); o sentido ficou o mesmo.

## Provas

- `npm test` (build + 53 testes): **53/53**, com o diagnóstico "Mac com fatos PROVISÓRIOS". O site não tem `node_modules` e downloads não estavam autorizados: o build usou um link temporário para o esbuild 0.28.1 já instalado em `MaWall/restaurant-os` (o site pede ^0.24.2); `index.html`, `site.min.css` e `site.min.js` regenerados pelo build foram restaurados byte a byte e o link removido. Depois disso, `node --test tests/site-contract.test.mjs`: 53/53 no estado entregue.
- Com fatos reais simulados (cópia do site, `release.mjs --macos` com SHA fictício não zero): 53/53, sem diagnóstico, versões do Mac em `vercel.json`.
- CLI conferida numa cópia: `--macos` grava e é idempotente; SHA provisório e `files` sem `x64` são recusados (saída 1); `release-windows.mjs --manifest` funciona; sem argumentos, saída 2.
- Navegador (Chrome headless pelo `scripts/dev.mjs`, trava `r3-browser.lock` respeitada; esperou ~1 h o corretor R4), com a **CSP real do `vercel.json` injetada** em cada documento: nenhum erro da página. Os únicos bloqueios foram 10 scripts injetados pelo antivírus desta máquina (Kaspersky), barrados pela CSP.
- Dica pelo sistema: UA de Mac abre o Mac com "Este computador"; UA de Windows abre o Windows; iPhone mostra "Instale no computador do restaurante" e começa pelo Windows; Windows abrindo `/baixar#mac` abre o Mac.
- Interação: toque em Windows troca a aba e grava `#windows`; seta para a direita volta ao Mac com foco; a conferência do Mac respondeu match / mismatch / invalid (com os provisórios os dois SHA são zeros, por isso o x64 casou com arm64; o teste unitário cobre o caso real); clique em chip Apple mostra o aviso de download.
- Linhas medidas (altura / altura da linha) a **360 e 390 px**: avisos 2, passos do Mac 2, títulos dos passos 1, dicas 2, botões do Mac 2. Transbordo horizontal 0 em todas as capturas.

Capturas em `auditoria/desktop-mac-20261003/site-shots/` (escala 2x): `390-{mac,windows}-{light,dark}.png` e `-pagina-inteira.png`, `1280-{mac,windows}-{light,dark}.png` e `-pagina-inteira.png`, `390-iphone-light*.png`, `390-sem-javascript-pagina-inteira.png` (as duas seções em sequência), `390-mac-light-depois-do-clique.png`, `relatorio.json` (estados, interação, linhas).

## Para o passo final (antes de qualquer deploy)

1. **Os fatos do Mac são provisórios** (SHA-256 com 64 zeros, 100 MB / 105 MB, `macos/0.1.0-beta.4/…` no R2, publicado 03/10 12:00). Não publicar o site assim. Rodar no siteMaWall:
   `node scripts/release.mjs --macos C:/Users/Luiz/Documents/GitHub/MaWall-mac/restaurant-os/apps/desktop/dist/macos-release.json` e depois `npm test`.
   Formas aceitas: `{ channel: "piloto", version, publishedAt, signed: false, files: { arm64: {name,url,bytes,sha256}, x64: {…} } }` (também `files` como lista com `arch`, e `schema`/`platform` opcionais) ou a parte `macos` do `baixar.json`. Exige: `url` no host R2 do dono terminando no nome do arquivo, nome `MaWall-<versão>-….zip` com `arm64` no do chip Apple e sem `arm64`/`universal` no Intel, SHA minúsculo, mesma versão nos dois, `signed: false`. O `artifactName` do app (`MaWall-${version}-macos-${arch}.${ext}`) já bate.
2. **Conflito com o README do app (onda em andamento):** ele diz "Não orientar ninguém a desligar o Gatekeeper ou a rodar comandos no Terminal", mas o pedido do dono pôs o `xattr` no passo 4 da página. Um dos dois precisa mudar.
3. O README do app manda clicar **OK** no aviso; a página diz "OK ou Concluído" porque no macOS 15 o botão se chama Concluído.
4. O Mac está em **0.1.0-beta.4** e o Windows publicado em **0.1.0-beta.3**; a página mostra cada um, e o `og:description` diz "Windows 0.1.0-beta.3 · Mac 0.1.0-beta.4.".
5. Ao commitar, não incluir `index.html`/`site.min.*` (o `npm test` muda o carimbo `?v=`); no estado entregue eles estão iguais ao `origin/main`.
6. A home continua sem link para `/baixar` e a página continua fora do sitemap (testes mantidos).

## Passo final: fatos reais do Mac (03/10/2026, ~18:40-18:50 UTC)

Ramo `claude/baixar-mac` do siteMaWall, ainda sem commit. Fins de linha LF conferidos em todos os arquivos tocados.

### O script recusava o manifesto real

`node scripts/release.mjs --macos …/apps/desktop/dist/macos-release.json` saiu com `manifesto inválido: macos.arm64: campos diferentes do esperado`. O `package-mac.mjs` grava `arm64` e `x64` no topo, cada um com `{name, url, bytes, sha256}`, além de `schema: 1`, `builtAt`, `adhoc` e `minimumSystemVersion`. O script só aceitava `files: {…}` ou a parte `macos` do `baixar.json`. A rodada anterior simulou fatos reais em outro formato, por isso não pegou o erro.

Correção em `scripts/release.mjs`:
- **Nova forma C:** o `macos-release.json` do app, como a publicação no R2 o deixa.
- **Recusas novas, todas com mensagem clara:**
  - build ainda não enviado (`publishedAt: null` ou zip sem `url`): "build ainda não publicado no R2";
  - `minimumSystemVersion` diferente de `13.0`, porque a página afirma "Requer macOS 13 Ventura";
  - `adhoc` diferente de `true`;
  - `schema` diferente de 1 ou `platform` diferente de `macos`.
- **Constante `MAC_MINIMUM`:** exportada. O teste exige que a frase da página use esse número.
- **Testes:** +11 asserções no teste "a linha de comando lê o manifesto…". O total segue 53 testes.

### Tamanho do Mac em MB decimais

O Finder e o Safari mostram MB decimais (130.100.374 bytes = "130,1 MB"). A página dizia 124 MB, porque usava a conta do Windows (÷ 1.048.576).
- **Mac:** agora usa ÷ 1.000.000, então mostra 130 MB e 136 MB.
- **Windows:** sem mudança, segue 115 MB, como o Explorador mostra.
- **Bytes exatos:** continuam ao lado do tamanho.
- **Teste e README:** atualizados (107→112, 112→117 MB no exemplo).

### Publicado na página

Comando: `release.mjs --macos <dist/macos-release.json>`.

| Mac | Botão | Arquivo | Bytes | SHA-256 (página, minúsculas) |
|---|---|---|---|---|
| chip Apple | M1, M2, M3… · 130 MB | MaWall-0.1.0-beta.4-macos-arm64.zip | 130.100.374 | 054b260b2e0c39b87f7244e7f863b0e7cee1724f8cf0a90f1f2341b766f9972f |
| Intel | Processador Intel · 136 MB | MaWall-0.1.0-beta.4-macos-x64.zip | 135.709.801 | f251e781746386cb45033be8066970f18a8ce7f014e17a9a70468685070b40b6 |

- **Versão e data:** "Versão 0.1.0-beta.4 · publicada em 3 de outubro de 2026", com `publishedAt` 2026-10-03T18:39:12.402Z.
- **`vercel.json`:** ganhou `/baixar/mac/apple/0.1.0-beta.4` e `/baixar/mac/intel/0.1.0-beta.4`. `/baixar/mac/apple` e `/baixar/mac/intel` apontam para as URLs reais.
- **Windows:** sem mudança, segue 0.1.0-beta.3.
- **Conferência independente** (node lendo a página, o `vercel.json` e o `baixar.json` contra o `dist/macos-release.json`):
  - nome, URL, bytes, SHA, versão e `publishedAt` iguais;
  - SHA e comando `shasum` presentes na página;
  - os dois redirecionamentos de cada chip certos;
  - nenhum SHA de zeros e nenhum `r2.dev` na página.

### Links públicos conferidos

- **HEAD:** 200 nos dois zips, `application/zip`, Content-Length 130100374 e 135709801.
- **GET inteiro:** o arquivo foi lido em fluxo e passou pelo hash sem ir para o disco. Os dois deram `ok: true`, com bytes e SHA-256 iguais aos publicados (arm64 em 2,9 s, x64 em 3,6 s).
- **Cabeçalhos dos zips:** `Cache-Control: public, max-age=31536000, immutable` e `Content-Disposition: attachment; filename="MaWall-0.1.0-beta.4-macos-<arch>.zip"`.
- **`macos/latest.json`:** 200, `no-cache`, 833 bytes, SHA-256 `d12e24e9…62801f`. É **byte a byte igual** ao `dist/macos-release.json`.
- **Instalador do Windows** (`MaWall-0.1.0-beta.3-windows-x64-setup.exe`): 200, 120356773 bytes.

### npm test

- **Resultado:** 53/53, **sem** o diagnóstico "Mac com fatos PROVISÓRIOS".
- **Build:** rodou com o mesmo link temporário para o esbuild 0.28.1 do MaWall (junção em `node_modules/esbuild`, removida depois; `node_modules` não existe mais).
- **Arquivos do build:** `index.html`, `site.min.css` e `site.min.js` foram restaurados. `git diff HEAD` deles está vazio, então não há o que excluir do commit.
- **Sem o build:** `node --test` dá 53/53.

### Capturas finais

As capturas estão em `site-shots/` (21 arquivos + `relatorio.json`).
- **Trava:** `r3-browser.lock` tomada e devolvida duas vezes, 18:47:41-18:47:58 e 18:48:43-18:48:58 UTC. Valem as da segunda vez.
- **Script:** `scratchpad/baixar-mac/final/capture.mjs`. Agora só apaga a trava se ela ainda for dele (o da rodada anterior apagava sempre).
- **Fatos lidos em cada estado:** 390x844 e 1280x800, claro e escuro, Mac e Windows pré-escolhidos, iPhone. Em todos aparecem os SHA reais, "130 MB"/"136 MB" e "Versão 0.1.0-beta.4". O pré-escolhido é o do sistema, o transbordo é 0 e não há imagem quebrada.
- **Conferência do Mac:**
  - x64 colado em maiúsculas → "match:dl-sha-x64";
  - arm64 colado como o `shasum` escreve → "match:dl-sha-arm64";
  - outro SHA → "mismatch";
  - texto curto → "invalid".
  - Antes, com os zeros, o x64 casava com o arm64.
- **`390-mac-light-depois-do-clique.png`:** na rodada anterior era **idêntica byte a byte** a `390-mac-light.png`, porque o aviso fica abaixo da dobra. Agora rola até o aviso antes de capturar.
- **`1280-mac-light-depois-do-clique.png` (novo):** a 1280x800, sem rolar, o aviso "O download começa em instantes…" fica entre 739 e 803 px de 800. O texto aparece, só o respiro de baixo é cortado.
- **Linhas:** todas as mensagens têm no máximo 2 linhas a 360 e 390 px (39 itens em cada largura).
- **Erros:** 11 registros, todos scripts do antivírus Kaspersky barrados pela CSP. Nenhum erro da página.

### Ainda aberto (não é do site)

1. **Conflito com o README do app** (`MaWall-mac/…/apps/desktop/README.md`, linhas 137 e 141, ainda iguais):
   - o README manda clicar em **OK** e diz "Não orientar ninguém … a rodar comandos no Terminal";
   - a página diz "OK ou Concluído" (Concluído é o nome do botão no macOS 15) e tem o `xattr -dr com.apple.quarantine /Applications/MaWall.app` no passo 4.
   - Um dos dois precisa mudar antes do deploy. Não mexi no README do worktree, onde outra onda escreve.
2. **Mac real:** nada foi aberto num Mac real ainda. O caminho "Abrir Mesmo Assim" e o aviso "danificado" do passo 4 seguem sem prova.
3. **Para commitar no siteMaWall:**
   - modificados: `README.md`, `assets/css/baixar.css`, `assets/js/baixar.js`, `baixar.html`, `baixar.json`, `scripts/release-windows.mjs`, `tests/site-contract.test.mjs`, `vercel.json`;
   - novos: `assets/img/baixar/` e `scripts/release.mjs`.
   - O push em `main` publica na Vercel.
