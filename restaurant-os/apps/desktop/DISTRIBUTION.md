# Distribuição, atualização e prova por aparelho

Este protocolo cobre OPS-P05/DM-OP01/DM-OP02. O código local oferece inventário, recibos verificáveis, assinatura de manifesto e preflight de transição. Não existe download ou instalação automática. A raiz de confiança está vazia e a ativação está desabilitada em `release-trust.json`. Nenhum certificado de produção foi criado; os testes usam chaves efêmeras.

## Inventário e recibos

Na pasta `apps/desktop`, use Node/pnpm fixados pelo monorepo:

```powershell
pnpm distribution:inventory
pnpm distribution:readme
pnpm distribution:check
node scripts/distribution-inventory.mjs --template windows-x64
node scripts/distribution-inventory.mjs --template macos-x64
node scripts/distribution-inventory.mjs --template macos-arm64
node scripts/distribution-inventory.mjs --template ios-pwa
node scripts/distribution-inventory.mjs --template android-pwa
node scripts/distribution-inventory.mjs --receipt caminho/recibo.json
```

O bloco de versão do README é gerado do pacote. O inventário lê somente `dist/release-manifest.json`, `dist/macos-release.json`, os artefatos esperados da versão local e `apps/web/dist/{version.json,manifest.webmanifest}`. A ausência de um arquivo aparece como ausência, e a divergência de versão como divergência. Nenhum resultado local informa, por inferência, o que está publicado.

Um recibo pertence a uma versão, commit, arquitetura, modelo de aparelho e versão do SO. Cada caso permanece pendente até receber observação, responsável, data e arquivo de evidência com SHA-256. O comando confere o conjunto completo de casos e os hashes dos arquivos locais. Ele atesta a consistência do registro do operador, não observa o papel nem transforma declaração em certificação independente. `not-applicable` não libera etapas físicas; só é aceito para notarização no Windows e ausência de instalador nativo na PWA.

As nove etapas são independentes: **build, hash, assinatura do manifesto, assinatura do SO, instalação, atualização, rollback, impressão e rede/offline**. Suite verde não preenche etapas físicas. Aceitação pelo spooler não preenche impressão no papel. `version.json` identifica o build web; a versão do pacote web sozinha não identifica o release.

## Manifesto e âncoras de confiança

Os manifestos v1 existentes continuam sendo metadados de distribuição manual. `signed: false` é explícito. Eles não são aceitos como autorização no preflight novo, e o publicador existente não foi ligado a um atualizador.

O envelope local v1 contém somente `schema`, `algorithm: "Ed25519"`, `keyId`, `payload` (JSON UTF-8 codificado em Base64) e `signature` (assinatura dos bytes exatos, em Base64). O payload v2 tem:

| Campo | Contrato |
| --- | --- |
| `product` | `com.mawall.desktop` |
| `platform` | `windows-x64`, `macos-x64` ou `macos-arm64` |
| `channel` | `canario`, `piloto` ou `estavel`; estável recusa prerelease |
| `version`, `sequence` | SemVer sem build metadata; sequência inteira crescente por canal/plataforma |
| `publishedAt`, `expiresAt` | ISO UTC com milissegundos; validade máxima de sete dias; sem data futura |
| `operation` | `update` ou `rollback`; rollback exige `rollbackFrom` igual à versão instalada |
| `file` | Nome derivado da versão/plataforma, URL HTTPS versionada, bytes exatos e SHA-256 |
| `compatibility` | `minimumOS`, `readStoreVersions`, `writesStoreVersion` |
| `osSigning` | `kind` (`authenticode`/`developer-id`), `identity`, `notarized`; declaração do publicador, ainda exige verificação no SO |

A URL precisa pertencer à origem exata revisada em `release-trust.json`, com caminho `/windows/<versão>/<arquivo>` ou `/macos/<versão>/<arquivo>`, sem credenciais, parâmetros ou fragmento. O preflight não acessa essa URL. Ele confere apenas o artefato local explicitamente indicado.

Antes de um canal real, o responsável de release precisa cadastrar a chave pública confiável no arquivo local revisado: `id`, PEM público `publicKey`, `notBefore`, `notAfter`, `platforms`, `channels`, `operations` e opcional `revoked`. Chaves de atualização comuns devem ter apenas `operations: ["update"]`; rollback requer autoridade própria ou concessão explícita revisada. Uma chave enviada no feed nunca é adotada. Rotação deve distribuir a nova chave pública por canal já confiável, permitir janela de transição curta e então revogar a anterior; não há bootstrap remoto automático.

O assinador offline recebe o caminho da chave privada somente por `MAWALL_RELEASE_PRIVATE_KEY_FILE` no ambiente do processo de release restrito. Não use o repositório, a conversa, variáveis VITE ou o instalador para armazenar chave privada. Para chave em HSM/KMS, o operador pode produzir o mesmo envelope fora deste helper; não há integração com um provedor de chaves nesta implementação.

```powershell
# Somente com chave REAL já provisionada no ambiente restrito; não gera chaves.
node scripts/sign-release-manifest.mjs payload.json ID_DA_CHAVE manifesto-assinado.json
# Não sobrescreve destino, não publica e não ativa o canal.
```

Uma assinatura Ed25519 do manifesto não substitui Authenticode nem Developer ID/notarização. A documentação do [Electron sobre assinatura](https://www.electronjs.org/docs/latest/tutorial/code-signing) separa assinatura e notarização no macOS. O pacote local atual usa assinatura ad-hoc para o Mac; ela não satisfaz a identidade requerida aqui. As opções pertencem ao [electron-builder v26](https://www.electron.build/v26/docs/api/app-builder-lib.interface.macconfiguration/), versão principal usada neste repositório.

## Preflight local de atualização ou rollback

O estado local é um recibo controlado pelo operador, não um campo vindo do manifesto:

```json
{
  "schema": 1,
  "platform": "windows-x64",
  "channel": "piloto",
  "version": "0.1.0-beta.8",
  "osVersion": "10.0.26200",
  "highestSequence": 0,
  "storeVersion": 1,
  "retained": []
}
```

Os valores acima são exemplo de formato, não recibo de aparelho. `retained` guarda os artefatos anteriores efetivamente preservados: `{version, bytes, sha256, storeVersion}`. O arquivo deve permanecer junto às evidências da instalação com acesso restrito. Nunca diminua `highestSequence` para aceitar um manifesto antigo. A primeira instalação de um canal demanda bootstrap supervisionado: a sequência inicial não pode ser deduzida de `latest.json` não confiável.

```powershell
node scripts/release-preflight.mjs --manifest manifesto-assinado.json --artifact instalador-local.exe --state estado-local.json --devices devices-v1.json
```

O comando verifica assinatura, escopo da chave, relógio, sequência, versão, OS, formato do armazenamento, bytes e hash do artefato. A raiz de confiança vazia bloqueia um uso real por padrão. Upgrade exige versão maior. Rollback exige um manifesto **novo**, com sequência maior, assinatura autorizada para rollback, origem instalada exata e hash/bytes da versão anterior retida. Não existe opção `--force` ou `--trust` recebida do feed.

O plano devolvido exige o mesmo formato de armazenamento de dispositivos na leitura e na escrita: uma migração de `devices-v1` exige prova e plano próprios. Nenhuma transição apaga configuração, histórico, idempotência, sessão ou estado da janela. O snapshot de dispositivos recebe hash e precisa ser refeito imediatamente antes da instalação. O CLI não grava estado, backup nem sequência e nunca executa um arquivo.

No Windows, há duas proteções no produto: o app recusa o pedido do instalador enquanto houver envio ou resultado incerto e congela novos envios durante o encerramento; o NSIS lê o histórico persistido, inclusive com o app fechado, e só continua com retorno **exato** `0 + CLEAR`. Falha de leitura, schema desconhecido, corrupção, timeout e incerteza bloqueiam a substituição; em modo silencioso o instalador sai com erro. A conferência manual em Dispositivos é a única forma de resolver incerteza. Cancelar o encerramento por alterações não salvas libera novos envios. Shutdown do SO conserva o comportamento de emergência existente e recupera `submitting` como `uncertain` na próxima abertura.

O NSIS não impede que um usuário force a substituição dos binários por outros meios. Uma abertura concorrente depois da última leitura ainda exige prova no instalador/aparelho real. No Mac, a cópia manual do `.app` não passa pelo NSIS: use o preflight, feche o app e confira o histórico antes da substituição. Não se afirma atualização atômica nem autoUpdater operacional. O [autoUpdater do Electron](https://www.electronjs.org/docs/latest/api/auto-updater/) possui ciclo próprio de fechamento de janelas; conectá-lo futuramente exige conservar estas barreiras antes de chamar instalação.

## Protocolo de bancada por plataforma

Em 13/10/2026 o usuário informou disponibilidade de **Windows, Mac Intel e iOS**, sem modelos/versões. Apple Silicon e Android ainda precisam de aparelho confirmado. A disponibilidade não é evidência de execução. Registre os dados do aparelho e do driver no recibo antes de testar.

1. Gere artefato por commit com ferramentas fixadas, confira arquitetura, tamanho e hash. Preserve a versão anterior e seus hashes; não sobrescreva arquivos versionados. O canário assinado deve ter sequência nova e destino limitado antes de avançar piloto/estável. A promoção é uma ação futura do responsável, não executada por estes comandos.
2. Verifique a assinatura no SO de destino e a identidade esperada: Windows `Get-AuthenticodeSignature`/`signtool verify`; Mac `codesign --verify --deep --strict`, identidade/Team ID, `spctl --assess` e `xcrun stapler validate`. Guarde saída, versão da ferramenta e hash do artefato. Não desative proteções do SO para aprovar este gate.
3. Faça instalação limpa no perfil de teste, login/MFA e inicialização. Atualize e reinstale, comparando rotas, histórico, tentativas e permissões antes/depois. Não copie cookies ou credenciais para recibos. Feche naturalmente o app antes de fazer backup completo do perfil; backup em uso não é prova de consistência. Retenha esse backup sem usá-lo como restauração automática de histórico antigo.
4. Windows e Mac: registre modelo de térmica, driver, USB/rede, largura e gaveta compatível. Imprima documento longo com acentos, largura e corte. Registre papel, teste falta de papel, fila parada e desconexão. Interrompa a bancada depois da entrega ao spooler, reabra e confirme que não há reenvio automático, mesmo mudando horário do recibo. A gaveta deve ser exclusivamente manual, com confirmação a cada tentativa e sem evento financeiro.
5. Tente atualizar durante envio e com resultado incerto: a substituição deve ser recusada, sem nova impressão. Depois da conferência física explícita, repita com a fila resolvida. Se assinatura/hash/rede falharem, conserve o binário atual. Faça rollback supervisionado ao artefato retido, preservando **o histórico mais recente**, sem restaurar automaticamente um backup antigo que possa reabrir idempotência. Confirme nenhuma duplicata.
6. Teste perda e volta da rede, reinício sem rede, expiração de sessão e recuperação. Desktop é cliente online: a tela local indisponível e o histórico de impressão não provam operação completa offline. No Mac, mantenha a ponte web de impressão `darwin` bloqueada até o recibo físico CUPS passar; esta mudança não a habilita.
7. iOS/Android: use PWA real, registre browser/SO/modelo, instalação na tela inicial, abertura standalone, safe area, teclado, login/MFA, suspensão/retomada, atualização com worker esperando e operações pendentes. Confira fila/idempotência e reconciliação somente nos fluxos offline efetivamente suportados; não atribua à PWA a ponte ESC/POS desktop. A aprovação iOS não cobre Android, nem Mac Intel cobre Apple Silicon.

Assinatura real, notarização, instalação do novo pacote, impressão física, atualização/rollback físico e validação móvel permanecem etapas externas até haver seus recibos. Os helpers locais permitem prepará-las e detectar regressões sem fingir que foram realizadas.
