# MaWall para Mac: build e publicação (03/10/2026)

Worktree `C:/Users/Luiz/Documents/GitHub/MaWall-mac`, ramo `feat/desktop-mac` (base `origin/main` 93533cfd), com o port do Mac não commitado por cima. Não fiz commit, push, `git add` nem `pnpm install`. Os três builds com Docker rodaram sob o semáforo `r3-browser.lock` (rótulo `desktop-mac-build`). A trava foi devolvida no fim de cada um.

## Resultado

Versão **0.1.0-beta.4**, canal piloto. Assinatura ad-hoc, sem conta da Apple: `signed: false`, `adhoc: true`. Requer macOS 13.0.

| Mac | Link público | Bytes | SHA-256 |
|---|---|---|---|
| chip Apple (arm64) | https://pub-0c5e4704556345429a9c6120e9983b1b.r2.dev/macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-arm64.zip | 130100374 | `054b260b2e0c39b87f7244e7f863b0e7cee1724f8cf0a90f1f2341b766f9972f` |
| Intel (x64) | https://pub-0c5e4704556345429a9c6120e9983b1b.r2.dev/macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-x64.zip | 135709801 | `f251e781746386cb45033be8066970f18a8ce7f014e17a9a70468685070b40b6` |

- **Manifesto:** https://pub-0c5e4704556345429a9c6120e9983b1b.r2.dev/macos/latest.json (833 bytes, SHA-256 `d12e24e9e2e999b72f5790cb8de77bc218f2027503535a7e26ee36e9fc62801f`). Tem o mesmo conteúdo, byte a byte, de `apps/desktop/dist/macos-release.json`: `builtAt` 2026-10-03T18:36:30.050Z, `publishedAt` 2026-10-03T18:39:12.402Z, `minimumSystemVersion` "13.0" e, por arquitetura, `name`, `url`, `bytes` e `sha256`.
- **Arquivos locais**, em `C:/Users/Luiz/Documents/GitHub/MaWall-mac/restaurant-os/apps/desktop/dist/` (pasta no `.gitignore`):
  - os dois zips;
  - `macos-release.json`;
  - `macos-build.json`, o recibo do build: versões e cada Mach-O conferido;
  - `macos-signature-arm64.txt` e `macos-signature-x64.txt`, o `rcodesign print-signature-info` do binário principal.

## Arquivos do repositório

- **Novo:** `restaurant-os/apps/desktop/scripts/package-mac.mjs` (LF, comentários em pt-BR). Os três builds rodaram com o SHA-256 `7b843234…0d174b`. Depois disso mudei só um comentário do cabeçalho; o arquivo final tem SHA-256 `33901f8d44642b873dc0f4baab390acc2d719746ff62380b9e111dd07fd2c2fa`. O código não mudou: o comentário só diz que o `rcodesign verify` pode falhar no CMS vazio.
- **README** (`restaurant-os/apps/desktop/README.md`):
  - a seção "Gerar o Mac" agora nomeia o script e descreve os quatro passos e o `.icns`;
  - a seção "Distribuição" ganhou o roteiro de publicação do Mac com o wrangler.
- **Testes:** `node --test test/*.test.cjs` dá 115/115. O `visual-language.test.cjs` também lê o script novo.

## Comandos

```sh
# imagem (download aprovado)
docker pull node:22-bookworm     # digest sha256:363e1587494626837fa7f9a23bdb453d13b0ff3c67c705c2805cfc69c2d2fad7 (criada 2026-09-23, linux/amd64)

# build (no Windows, dentro de apps/desktop, sob o semáforo)
node <scratchpad>/desktop-mac/with-lock.mjs desktop-mac-build node scripts/package-mac.mjs

# publicação (em services/external-watchdog do checkout principal, wrangler 4.131.1 já autenticado)
pnpm exec wrangler r2 object get "mawall-downloads/macos/0.1.0-beta.4/<zip>" --remote --file <tmp>   # -> "The specified key does not exist." (os 3)
pnpm exec wrangler r2 object get "mawall-downloads/macos/0.1.0-beta.4/<zip>" --remote --pipe        # de novo, logo antes de cada put: ausente
pnpm exec wrangler r2 object put "mawall-downloads/macos/0.1.0-beta.4/<zip>" --file "C:/…/dist/<zip>" --remote \
  --content-type application/zip --cache-control "public, max-age=31536000, immutable" \
  --content-disposition 'attachment; filename="<zip>"'
node <scratchpad>/desktop-mac/public-check.mjs get <url pública> <bytes> <sha256>                    # baixa inteiro e compara
pnpm exec wrangler r2 object put "mawall-downloads/macos/latest.json" --file "C:/…/dist/macos-release.json" --remote \
  --content-type "application/json; charset=utf-8" --cache-control no-cache
```

Fora o comando pedido, só acrescentei `--cache-control` e `--content-disposition`, os mesmos cabeçalhos que o `publish-release.mjs` do Windows usa.

## O que o `package-mac.mjs` faz

1. **No Windows**, chama o `docker run --rm` com três montagens:
   - `apps/desktop` só leitura em `/src`;
   - `dist/` em `/out`, que recebe só os zips prontos;
   - o volume `mawall-desktop-mac-cache` em `/cache`.

   O trabalho todo acontece em `/build`, no disco do contêiner, e não num bind mount do Windows, para os links simbólicos do `Electron.framework` sobreviverem.
2. **Cópia** de `package.json`, `src/` e `assets/`, com permissões normalizadas (pastas 0755, arquivos 0644).
3. **Instalação:** `npm install --no-save electron-builder@26.16.1 electron@44.4.4` com `ELECTRON_SKIP_BINARY_DOWNLOAD=1`. O script confere as versões instaladas e confirma que não existe `node_modules/electron/dist`.
4. **Ícone:** o `.icns` sai de `assets/icon-mac.png` com o ImageMagick 6.9.11-60 da própria imagem:
   - 11 entradas, de 16 a 1024 px;
   - 98051 bytes, SHA-256 `eed053c0…858152`.
5. **Montagem:**

   ```
   electron-builder --mac dir --arm64 --x64 --publish never --config.npmRebuild=false --config.mac.icon=/build/icon/icon.icns
   ```

   Variáveis de ambiente:
   - `CSC_IDENTITY_AUTO_DISCOVERY=false`;
   - `XDG_CACHE_HOME=/cache`, de onde o electron-builder 26 tira a pasta dos zips do Electron;
   - `ELECTRON_BUILDER_ICONS_TOOLSET_DIR` apontando para uma pasta vazia: qualquer conversão de ícone que sobrar falha em vez de baixar.

   O build reprova se o log do electron-builder mostrar qualquer download com rótulo diferente de `electron`. Os fuses foram gravados e o electron-builder pulou a assinatura ("supported only on macOS").
6. **rcodesign 0.29.0:**
   - pacote `apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz`, SHA-256 fixado `dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002`;
   - o `.sha256` publicado no release é baixado a cada build e precisa ser igual ao valor fixado;
   - o tarball em cache é conferido de novo antes de usar.

   Depois, `rcodesign sign <MaWall.app>` assina ad-hoc e por inteiro: 4 helpers, 4 frameworks, os Mach-O soltos (`chrome_crashpad_handler`, `libffmpeg.dylib`, `libvk_swiftshader.dylib`, `ShipIt`) e o binário principal.
7. **Zip** pelo `zipfile` do Python (a imagem não tem `zip`):
   - links simbólicos gravados como links (modo `S_IFLNK`, host Unix);
   - pastas como entradas próprias;
   - modo Unix de cada arquivo preservado.
8. **Conferência da cópia aberta** (`unzip`), para cada arquitetura. O build para no primeiro problema.
   - **Árvore:** idêntica à assinada (tipo, destino de link, bit de execução, tamanho e SHA-256 de cada arquivo).
   - **Cada Mach-O:**
     - fatia da arquitetura certa, também pelo `file -b`;
     - flags com `ADHOC` e sem `RUNTIME`;
     - CMS vazio (8 bytes);
     - `codeLimit` igual ao início da assinatura;
     - hash de cada página de código refeito;
     - slots especiais 2, 4, 5, 6 e 7 conferidos contra os blobs; slots 1 e 3 zerados fora de um executável principal.
   - **Cada bundle** (9):
     - cada entrada de `files2` do `_CodeSignature/CodeResources` (hash2, destino de link, cdhash do código aninhado);
     - slots 1 (Info.plist) e 3 (CodeResources) do executável principal.
   - **App:**
     - `Info.plist`: `com.mawall.desktop`, `MaWall`, `0.1.0-beta.4`, `LSMinimumSystemVersion` 13.0;
     - identificador da assinatura do binário principal;
     - `.icns` empacotado igual ao gerado;
     - `ElectronAsarIntegrity` igual ao SHA-256 do cabeçalho do `app.asar`;
     - fio de fuses no `Electron Framework`.
9. **Volta ao Windows:** o host mede de novo bytes e SHA-256 dos zips em `dist/`, compara com o que o contêiner mediu e grava o `macos-release.json`.

## Versões

| Peça | Versão |
|---|---|
| Imagem | `node:22-bookworm@sha256:363e1587494626837fa7f9a23bdb453d13b0ff3c67c705c2805cfc69c2d2fad7` (Node v22.23.3, npm 10.9.9, Debian 12.15) |
| electron | 44.4.4 (`electron-v44.4.4-darwin-arm64.zip` e `-darwin-x64.zip`, releases oficiais, checados pelo `@electron/get` com o SHASUMS256.txt do release) |
| electron-builder | 26.16.1 (283 pacotes npm instalados no contêiner) |
| rcodesign | apple-codesign 0.29.0 (release de 2024-11-29, o mais novo) |
| ImageMagick | 6.9.11-60 (já na imagem) |
| unzip / file / python3 | os da imagem |
| wrangler | 4.131.1 (de `services/external-watchdog`) |

## Conferência (build 3, o publicado)

Final do log do contêiner:

```
MaWall-0.1.0-beta.4-macos-arm64.zip: 130100374 bytes, SHA-256 054b260b2e0c39b87f7244e7f863b0e7cee1724f8cf0a90f1f2341b766f9972f
  13 Mach-O arm64 ad-hoc válidos, 9 bundles, 248 recursos conferidos, 14 links
MaWall-0.1.0-beta.4-macos-x64.zip: 135709801 bytes, SHA-256 f251e781746386cb45033be8066970f18a8ce7f014e17a9a70468685070b40b6
  13 Mach-O x64 ad-hoc válidos, 9 bundles, 248 recursos conferidos, 14 links
[lock] devolvida 2026-10-03T18:37:09.624Z
exit=0
```

Os 13 Mach-O de cada app, todos com flags `0x2` (ADHOC) e uma única fatia da arquitetura do app:

| Mach-O | Identificador da assinatura |
|---|---|
| `Contents/MacOS/MaWall` | `com.mawall.desktop` |
| 4 helpers (`MaWall Helper`, `(GPU)`, `(Renderer)`, `(Plugin)`) | `com.mawall.desktop.helper[.GPU/.Renderer/.Plugin]` |
| `Electron Framework` | `com.github.Electron.framework` |
| `chrome_crashpad_handler` | `chrome_crashpad_handler` |
| `libffmpeg.dylib` | `libffmpeg` |
| `libvk_swiftshader.dylib` | `libvk_swiftshader` |
| `Mantle` | `com.electron.mantle` |
| `ReactiveObjC` | `com.electron.reactive` |
| `Squirrel` | `com.github.Squirrel` |
| `ShipIt` | `ShipIt` |

O `file -b` confirma, por exemplo, "Mach-O 64-bit arm64 executable" e "Mach-O 64-bit x86_64 dynamically linked shared library".

- **Fuses** (iguais nas duas arquiteturas e no Windows): `runAsNode` 0, `enableNodeOptionsEnvironmentVariable` 0, `enableNodeCliInspectArguments` 0, `enableEmbeddedAsarIntegrityValidation` 1, `onlyLoadAppFromAsar` 1.
- **Assinatura do binário principal arm64** (`macos-signature-arm64.txt`): `CodeSignatureFlags(ADHOC)`, `identifier: com.mawall.desktop`, `digest_type: sha256`, três blobs (CodeDirectory, RequirementSet vazio de 12 bytes, CMS vazio de 8 bytes) e slots `Info (1)`, `RequirementSet (2)` e `Resources (3)`. É o mesmo formato que o `codesign -s -` da Apple grava.
- **Assinaturas de origem:** os binários do Electron chegam com `ADHOC | LINKER_SIGNED` e sem hardened runtime, então o rcodesign não herdou nenhum `runtime`.
- **Zip conferido do lado do Windows**, sem `unzip`, por `<scratchpad>/desktop-mac/zip-inspect.mjs`. Os dois zips dão o mesmo resultado:
  - 603 entradas (321 pastas, 268 arquivos, 14 links), 0 erro de CRC;
  - host Unix (3), raiz única `MaWall.app`;
  - 13 executáveis, os mesmos 13 Mach-O;
  - os links esperados: `Versions/Current -> A` e os atalhos da raiz de cada framework, como `Electron Framework -> Versions/Current/Electron Framework`.

### Publicação

Antes do envio:
- o link público dos três objetos respondia 404;
- o wrangler dizia "The specified key does not exist." para os três;
- uma nova checagem com `get --pipe`, logo antes de cada `put`, também deu ausente.

Conferência de volta pelo link público, com o arquivo baixado inteiro:

```
{"url":"…/macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-arm64.zip","status":200,"contentType":"application/zip","cacheControl":"public, max-age=31536000, immutable","contentDisposition":"attachment; filename=\"MaWall-0.1.0-beta.4-macos-arm64.zip\"","bytes":130100374,"sha256":"054b260b2e0c39b87f7244e7f863b0e7cee1724f8cf0a90f1f2341b766f9972f","ok":true}
{"url":"…/macos/0.1.0-beta.4/MaWall-0.1.0-beta.4-macos-x64.zip","status":200,"contentType":"application/zip","cacheControl":"public, max-age=31536000, immutable","contentDisposition":"attachment; filename=\"MaWall-0.1.0-beta.4-macos-x64.zip\"","bytes":135709801,"sha256":"f251e781746386cb45033be8066970f18a8ce7f014e17a9a70468685070b40b6","ok":true}
{"url":"…/macos/latest.json","status":200,"contentType":"application/json; charset=utf-8","cacheControl":"no-cache","bytes":833,"sha256":"d12e24e9e2e999b72f5790cb8de77bc218f2027503535a7e26ee36e9fc62801f","ok":true}
```

O `macos/latest.json` só foi gravado depois de os dois zips conferirem.

## Execuções e desvios

1. **Build 1** (18:27:48–18:28:42, sob a trava): **reprovado**, nada saiu.
   - O `rcodesign verify` 0.29.0 falha em toda assinatura ad-hoc com "CMS error: missing further values (at position 0)". O próprio rcodesign avisa que o verify "is known to be buggy". Agora o script refaz os hashes de página e slot e tolera essas três linhas, e só elas, quando o CMS tem 8 bytes.
   - O CodeResources dos helpers vem vazio, o que é legítimo: eles só têm executável e Info.plist. Agora só o app principal precisa ter entradas.
   - **Download fora da lista aprovada:** para converter o PNG em `.icns`, o electron-builder 26.16.1 baixou sozinho o `icons-bundle.tar.gz` (release `icons@1.2.3` de `electron-userland/electron-builder-binaries`, checado por ele com o SHA-256 `4e5bb546…066f9`). Ele só serviu ao build 1, que reprovou, e a uma montagem de depuração que não foi publicada. Apaguei o arquivo do volume de cache. A partir do build 2, o `.icns` sai do ImageMagick da imagem, a variável de ambiente impede o download e o script reprova qualquer download além do Electron. Os artefatos publicados não usaram esse conversor.
2. **Build 2** (18:33:13–18:34:27): aprovado, não publicado. O cache dos zips do Electron ainda usava a variável errada (`electron_config_cache`), então eles foram baixados de novo.
3. **Build 3** (18:36:01–18:37:09): aprovado e **publicado**. Mudanças em relação ao build 2: `XDG_CACHE_HOME=/cache` e o log sem o corpo do script de zip. O volume agora guarda os dois zips do Electron (253 MB).
4. **Fora da trava:** rodaram alguns contêineres curtos, todos com a mesma imagem e o volume:
   - sondagem das ferramentas da imagem;
   - download e `--help` do rcodesign;
   - uma montagem de depuração do arm64 (~1 min) para ler a saída do `rcodesign verify`;
   - limpeza do volume.

   O `docker pull` rodou sob a trava, terminando às 18:21:07.
5. **Downloads feitos:**
   - a imagem;
   - 283 pacotes npm (por instrução da tarefa) e o cache do npm;
   - os zips darwin do Electron 44.4.4 com o SHASUMS256.txt do release: 4× arm64 e 3× x64, porque o cache só passou a valer no build 3;
   - o rcodesign 0.29.0 e o `.sha256`/`SHA256SUMS` do release;
   - o `icons-bundle` do build 1, descrito acima;
   - metadados de release por `gh api`, sem arquivos.

## Ainda falta (num Mac real)

- **Gatekeeper:** abrir o zip baixado num Mac com chip Apple (o M1 do dono) e confirmar o caminho Ajustes → Privacidade e Segurança → "Abrir Mesmo Assim". A assinatura ad-hoc só foi conferida por recálculo; nenhum `codesign --verify --deep --strict` nem `spctl` rodou, porque exigem macOS.
- **Intel:** repetir num Mac Intel com macOS 13 ou mais novo.
- **Port:** os itens do relatório do port continuam valendo (impressão pelo CUPS, posição dos botões, ícones, notificação do primeiro fechar).
- **Site:** a página /baixar ainda não aponta para estes links. O `macos/latest.json` (ou o `dist/macos-release.json`) tem nome, URL, bytes e SHA-256 de cada zip.
