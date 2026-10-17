# Desktop beta.9 — preparação da central de impressão

Registro local de 17/10/2026 UTC. A versão de código `0.1.0-beta.9` adiciona a capacidade `printing.printEscPosTo`, necessária para a central conferir a impressora reservada antes do envio. A publicação do webapp não atualiza o executável instalado nos computadores.

## Artefato local

Foram gerados o instalador NSIS e a aplicação Windows x64 com Electron **44.4.4**, electron-builder **26.16.1**, Node **22.23.3** e pnpm **11.26.0**. O instalador permanece um piloto não assinado, sem instalação física validada. O ZIP alternativo contém a pasta completa da aplicação; não substitui o fluxo protegido de instalação/atualização do NSIS.

| Campo | Resultado |
| --- | --- |
| Instalador em `apps/desktop/dist/` | `MaWall-0.1.0-beta.9-windows-x64-setup.exe` |
| Tamanho do instalador | 120378999 bytes |
| SHA-256 do instalador | `24c642bc15686e7c3c2d63df03d7c7f04c5d058e96bf28407fcbec99b0dbb14d` |
| ZIP alternativo em `apps/desktop/dist/` | `MaWall-0.1.0-beta.9-windows-x64-unpacked.zip` |
| Tamanho do ZIP | 158359938 bytes |
| SHA-256 do ZIP | `13616500063625a9a9f29c750f3aa28822f9edfb9c2b10102f30d0ddecd853c2` |
| `resources/app.asar` SHA-256 | `9527be44e194e4dd6ba7e05fd1a1eb097848bf8972db6d30dfd22ad85e84d41a` |
| Arquitetura de `MaWall.exe` | PE AMD64 (`0x8664`) |
| Publicação / assinatura Authenticode | Não realizadas |
| Instalação e impressão física | Não testadas neste ambiente Linux |

Os 74 arquivos do ZIP foram comparados com a pasta gerada; os 34 arquivos de `src/` foram comparados byte a byte com o ASAR. O teste de integridade/CRC do NSIS e do seu `app-64.7z` passou. Os 75 arquivos desse payload correspondem à pasta gerada mais o `resources/elevate.exe` original do toolset NSIS fixado. O ASAR extraído do instalador é idêntico ao verificado, e `mawall-process-check.ps1`/`mawall-device-check.ps1` embutidos são idênticos às fontes das guardas de atualização. Foram conferidos os fuses: `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` e `EnableNodeCliInspectArguments` desativados; `EnableEmbeddedAsarIntegrityValidation` e `OnlyLoadAppFromAsar` ativados.

O pacote foi preparado sobre a base `c12954af533e3b86031ed7eb358c37f045f432e4`, com alterações locais da central ainda não commitadas no momento do build. Essa base **não identifica sozinha o conteúdo do pacote**. Antes de vinculá-lo ao commit final, compare novamente o conteúdo empacotado com aquele commit; regenere se algum arquivo distribuído ou configuração de build mudar. Nenhum manifesto de publicação foi criado.

## Validação de código

Na pasta `apps/desktop`, os comandos abaixo passaram com subtestes individuais registrados:

```sh
node --test --test-reporter=tap test/package.test.cjs test/release.test.cjs test/release-policy.test.cjs
# 47 testes passaram
node --test --test-reporter=tap test/printing.test.cjs test/security.test.cjs test/preload.test.cjs test/cups.test.cjs
# 43 testes passaram
node scripts/distribution-inventory.mjs --check-readme
```

O inventário local registra o instalador beta.9 e seu hash. `publish-release.mjs --dry-run` passou, sem upload nem manifesto publicado. Build e testes não preenchem as etapas de instalação, atualização, rollback ou impressão física do [protocolo de distribuição](../../apps/desktop/DISTRIBUTION.md).

## Geração nativa do desinstalador

O gerador Wine/i386 não funciona neste executor. A alternativa usada foi o próprio `UninstallerReader.exec` de **electron-builder 26.16.1**, já empregado pelo builder no caminho macOS Catalina para produzir o desinstalador sem executar o bootstrap Windows. Um adaptador temporário de build substituiu apenas a chamada `WineVmManager.execWine` para o caminho exato do bootstrap beta.9, exigindo argumentos vazios e uma única execução; qualquer outro pedido de Wine era recusado. O leitor gerou 139141 bytes, SHA-256 `524b271291ad48d3ee1a325a0c800fc1d5184afbc70ee5cfef9b12d4f513a60a`.

O restante foi compilado pelo builder normal com `prepackaged: dist/win-unpacked`, alvo `nsis/x64`, `publish: "never"` e `config.publish: []` para impedir inferência de canal/publicação. A compilação terminou com código **0**. O adaptador tem SHA-256 `3effc1a141d704f701875f28b4eb37716c45d4c43182aa15378c5164d0c71fbf`; nenhum arquivo instalado do electron-builder foi alterado. O script NSIS, as guardas, configurações do produto e fontes nativas permaneceram intactos. QEMU, binfmt e alterações do kernel não foram necessários.

## Impedimentos concretos

- **Upload manual existente:** `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` e `R2_SECRET_ACCESS_KEY` não estão provisionadas neste ambiente. Nenhum objeto versionado ou `latest.json` foi publicado.
- **Preflight de atualização assinada:** não há manifesto assinado real, estado do aparelho nem snapshot de dispositivos; `release-trust.json` permanece com `activation: "disabled"` e `trustedKeys: []`. Não foi gerada chave fictícia nem declarado sucesso do preflight.

A central automática fica disponível apenas no aplicativo Windows com a nova capacidade. Aplicativos anteriores preservam a prévia e exibem a necessidade de atualização. Ethernet, Wi-Fi, USB e Bluetooth dependem de fila Windows RAW/ESC-POS compatível; pedidos originados em celulares chegam ao servidor e são impressos pelo computador da central. O gate físico CUPS do Mac permanece em vigor.
