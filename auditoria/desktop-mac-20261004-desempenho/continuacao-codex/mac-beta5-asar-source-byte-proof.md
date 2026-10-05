# Mac beta.5: prova do código realmente contido nos ZIPs

Registro em **2026-10-04 23:34:42 UTC / 20:34:42 BRT**. A leitura real foi executada nesta sessão com HEAD **5a71fb0bab641f0a481c805e8237e1ab880e0cbe**, antes do commit beta.6 **9c172354daf768d84479cbafa47c3f0c9e22308f**, datado **23:31:41 UTC**. O comando da leitura não incluiu relógio absoluto; não atribuo o horário deste registro à execução anterior. A ferramenta registrou duração de **1,3 s**.

## Método realmente executado

Usado Python de `C:/Users/Luiz/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe`, sem executar Node, Docker ou app. `zipfile.ZipFile` leu o índice de cada ZIP e somente `MaWall.app/Contents/Resources/app.asar`; antes de descomprimir esse membro foi exigido tamanho de no máximo 1 MiB. Foram usados `read_asar` e SHA-256 da biblioteca padrão para ler o package.json, main.cjs e quit-guard.cjs em memória. O fonte do helper foi compilado em memória com `__name__=artifact_readonly`; nenhuma importação escreveu pycache e nenhum arquivo foi extraído.

Comparações: bytes do arquivo atual; bytes obtidos por `git show <SHA>:restaurant-os/apps/desktop/src/...` em **9b709a1ee69e8469e864204750e57322b4b818d7** e **5a71fb0bab641f0a481c805e8237e1ab880e0cbe**, normalizando apenas CRLF para LF para os blobs Git. A coincidência com o working source foi também **literal**, sem normalização. Os dados abaixo vêm dessas leituras de bytes, não dos campos de macos-build.json.

## Quatro arquivos realmente lidos

Raiz A: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/dist`.

Raiz B: `C:/Users/Luiz/Documents/MaWall-release-archive/macos-0.1.0-beta.5-20261004-202115-2dea418e725445f49943f78668676d7a`. O recibo de preservação nessa pasta marca cópia completa às **23:21:17.2591931 UTC**; essa é a hora da preservação, não a hora do ZIP seek.

Em **cada** raiz foram lidos:

- `MaWall-0.1.0-beta.5-macos-arm64.zip`
- `MaWall-0.1.0-beta.5-macos-x64.zip`

Os quatro resultados coincidiram:

| Conteúdo real | Bytes | SHA-256 |
|---|---:|---|
| app.asar | 280511 | d39ad119fe32213adbd5309e8242c700d7589f095ffb6a8f577f7f5b7a84ff3d |
| src/main.cjs | 53489 | b28ed4767fb4776489ff711076dc9b80ca6f9a55cb6669f9b3b95f3b88db5ec6 |
| src/quit-guard.cjs | 2875 | 8d74db59c3b4a516084386decd5c5703a890a2e61feb6a60070c393c023aaacb |

O package.json realmente lido do ASAR declarou **0.1.0-beta.5** nos quatro casos. Ambos os arquivos CJS coincidiram com as duas revisões Git e com os arquivos atuais. O SHA de todo o ASAR também coincide com o ASAR Windows identificado na prova independente `windows-beta5-internals-nsis-run1.json`.

## Conclusão e limites

O desktop Mac beta.5 local/preservado já contém o main.cjs e o quit-guard.cjs da main protegida, que inclui a correção desktop da **#416**. Uma beta.6 que altere somente versão e sua asserção de teste não acrescenta essa correção nem demonstra ganho de desempenho. O commit 9c172354 tem exatamente essas duas mudanças; não altera esses CJS.

**Não foi recalculado SHA de ZIP completo**, nem usado Node para hash integral. Não foi feito download/re-hash dos URLs públicos, teste em Mac físico, validação Gatekeeper, impressão ou medição de fluidez. A leitura comprova estes artefatos locais e sua cópia preservada; não é uma nova certificação remota. O novo build beta.6 deverá ter versões/hashes e provas próprias, calculadas após sua geração.
