# Round4 — comandos e guardas preparados

Preparação local, fora do repositório, sem leituras externas nem alterações de produção. Os helpers round3 e seus recibos foram preservados. Não executar um executor antigo com contrato292 nesta rodada.

```powershell
$taskNode = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe'
$taskEvidence = 'C:\Users\Luiz\Documents\Codex\2026-09-30\use-the-claude-design-mcp-https\work\repair-final-release\ui-round4'
$taskExecutor = Join-Path $taskEvidence 'round4-release-executor.cjs'
$taskReleaseSha = '<SHA40-final-revisado-e-merged-pelo-responsavel>'
```

Antes de qualquer promoção, o responsável termina QA e monta `round4-new-source-scope.json`: objeto com `baseSha` igual a `faa96e7b6be95e2564a6faa5773dfeb48b75cae5` e array `newFiles` contendo **somente** os novos arquivos de produto/testes/migration/assets/documentação revisados. Os arquivos tracked modificados desde essa base são coletados automaticamente. Os 349 arquivos históricos untracked são preservados e não são coletados automaticamente. Nenhum helper modifica o índice.

O rascunho `round4-new-source-scope.proposed.json` já relaciona os **23** novos arquivos de fontes/testes/migration/arte de todos os agentes vistos nesta preparação. O responsável revisa essa lista e inclui eventual documento final novo antes de criar o manifesto definitivo. Ele não deve incluir automaticamente o diretório histórico `auditoria/.../evidence`. Os oito novos arquivos do backend/motion estão também listados em `storefront-source-ownership.json`.

Inventário opcional fechado, somente leitura, que não cria baseline de pausa:

```powershell
& $taskNode (Join-Path $taskEvidence 'read-release-round4.cjs') read-status
```

A captura de 01/10 às 10:17 UTC constatou HEAD/origin/main/main remoto em faa96e7b, PR405 já merged/base main, sete deployments SUCCESS no mesmo SHA, autodeploy dos dois frontends enabled=true/canEnable=true e flags TABLE=false, senha/wallet=true, OTP=false/canal ausente nos cinco backends. Esse inventário é datado, não a aprovação strict293 nem prova do futuro release. Os mapas de variáveis/credenciais ficam apenas em RAM; só a projeção fechada é persistida em arquivo datado exclusivo.

```powershell
& $taskNode (Join-Path $taskEvidence 'round4-source-freeze.cjs') freeze (Join-Path $taskEvidence 'round4-new-source-scope.json')
& $taskNode (Join-Path $taskEvidence 'build-release-blueprint.mjs')
& $taskNode $taskExecutor dry-plan
```

O freeze é exclusivo, com `wx`, e não pode ser sobrescrito. Registra bytes SHA256, blob Git após filtros de atributos, schema, sete watchPatterns e dez inputs dos manifests/legacy alias/watchdog/roster. A promoção verifica o manifesto inteiro, cada byte no working tree, cada blob no target e a lista completa de mudanças base→SHA. Alteração após freeze, entrada ausente, arquivo adicional no merge ou recibo292 bloqueiam a promoção. O comando dry-plan não acessa rede e indica PENDING enquanto o freeze não existir.

Contrato atual: **293** migrations, head `20261001010000_loyalty_teaser_presentation`, SQL checksum `f3d91f3ab53b805de2ac71be5e6dd2b3c0b7d6681d27c20bfd2cad0f24e93a0e`, schema `sha256:d15736d98c1dd728`. O helper strict prova todos os sete pares nome/checksum revisados, além de readiness Onda2/Onda3 nos logs dos cinco deployments e fleet fresco. Diretórios ou versão isolada não provam aplicação SQL.

O responsável coordena a mudança autorizada `PUBLIC_TABLE=true` nos cinco backends após os gates e antes da ativação QR da Design. O executor **não escreve variáveis**. Exige nos cinco serviços `PUBLIC_CUSTOMER_PASSWORD_LOGIN=true`, `CUSTOMER_SAVED_CARDS_ENABLED=true`, `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=true` e canal OTP que não habilite SMS/WhatsApp. Ele verifica todos antes da primeira escrita de fallback, evitando uma promoção parcial por flags divergentes. Origem canônica e wallet já configuradas no round3 são apenas verificadas; operações configure-origin/configure-wallet foram removidas deste executor.

Existe um helper separado `round4-table-flag-transition.cjs` para a transição **única variável** autorizada pelo usuário. Seu default é dry-plan sem rede. A sintaxe foi confirmada no help da Railway instalada (`railway-variable-set-help.log`, 5.29.0):

```text
railway.exe variable set PUBLIC_TABLE=true -p <project-id-fixo> -e <production-id-fixo> -s <cada-um-dos-5-IDs-backend-fixos> --skip-deploys
```

Não executar a escrita antes da autorização operacional do responsável. O helper exige o freeze final intacto, scope/bytes atuais, baseline round4 exclusivo e frontends pausados, sete deployments SUCCESS no SHA anterior e todas as flags preservadas. Verifica **todos** os cinco mapas antes da primeira escrita e compara em RAM todos os valores das demais variáveis após cada escrita e no readback final. Ele nunca imprime credenciais/mapas brutos. Confirma os sete IDs de deployment inalterados; estado já true é mantido sem nova escrita, falha/timeout não causa retry nem rollback.

Pausar só storefront/web com baseline novo da rodada, antes do merge externo autorizado:

```powershell
& $taskNode $taskExecutor pause-frontends
```

O baseline `round4-frontend-autodeploy-baseline.json` marca round=4 e preserva exatamente o estado original de cada frontend. Não copiar um baseline anterior. A pausa não pode ser repetida para sobrescrever originais; timeout exige leitura e inspeção, sem retry automático.

**Antes do merge**, depois da pausa/freeze e da autorização operacional explícita, observar e configurar TABLE usando o SHA anterior comprovado:

```powershell
$taskPriorReleaseSha = 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5'
$taskTableFlag = Join-Path $taskEvidence 'round4-table-flag-transition.cjs'
& $taskNode $taskTableFlag dry-plan
& $taskNode $taskTableFlag read-status $taskPriorReleaseSha
& $taskNode $taskTableFlag configure-table $taskPriorReleaseSha
```

Resultado necessário: `TABLE_TRUE_FIVE_CONFIRMED_NO_DEPLOY`. Esse resultado significa configuração, preservação e ausência de novo deployment; os processos receberão TABLE=true no rollout do novo SHA. O gate da filial e os QR reais ainda são tratados separadamente pelo responsável. O comando configure-table **não foi executado nesta preparação**. Depois dele, o responsável realiza commit/PR/merge externamente, e os passos seguintes usam somente o novo `$taskReleaseSha`.

Após o responsável registrar o SHA definitivo e realizar commit/merge externamente:

```powershell
& $taskNode $taskExecutor read-status $taskReleaseSha
```

Observar os cinco builds automáticos. Só existe fallback explícito para target ausente/SKIPPED:

```powershell
& $taskNode $taskExecutor deploy-backends $taskReleaseSha
```

Target SUCCESS ou em BUILDING/QUEUED/INITIALIZING/DEPLOYING/WAITING não recebe redeploy. FAILED no mesmo SHA exige inspeção. Metadata ausente durante build é transitória e não prova sucesso; metadata contraditória é rejeitada. API é o único migrador; os quatro workers usam wait-strict no predeploy e strict na inicialização.

Depois de cinco SUCCESS no SHA, verificar strict e promover os dois frontends exclusivamente pelo executor central:

```powershell
& $taskNode $taskExecutor strict-schema $taskReleaseSha
& $taskNode $taskExecutor deploy-frontends $taskReleaseSha
```

É necessário `STRICT293_PASS`. A promoção exige recibo fresh<=10min, cinco IDs idênticos, runtime/fleet schema correto e fleet<=90sec, baseline round4 pausado e origem `https://pedir.mawall.com.br`. O helper frontend isolado rejeita `deploy-frontends`, impedindo promoção sem strict central. Tokens ficam em RAM e não são enviados para endpoints públicos/frontends.

Quando os sete estiverem SUCCESS:

```powershell
& $taskNode $taskExecutor read-status $taskReleaseSha
& $taskNode $taskExecutor strict-schema $taskReleaseSha
& $taskNode $taskExecutor verify-release $taskReleaseSha
& $taskNode $taskExecutor restore-frontends $taskReleaseSha
& $taskNode $taskExecutor retag-watchdog $taskReleaseSha
```

`WHOLE_SEVEN_STRICT293_RUNTIME_PASS` inclui cinco backends/fleet e versões públicas do storefront/web no mesmo SHA. Restore é explícito, somente para os originais do baseline. Retag repete source/remote/IDs/freshness imediatamente antes da única escrita no watchdog existente, com `keep_vars=true` e roster completo. Não gira chaves, não retaga parcialmente e não publica material secreto.

Copiar do recibo só o `retagStartedAt` UTC:

```powershell
& $taskNode (Join-Path $taskEvidence 'round4-watchdog-readonly.cjs') read-status $taskReleaseSha '<retagStartedAt-UTC-do-recibo>'
```

A leitura exige um único recibo round4, sete identidades, cinco componentes strict293 vinculados ao source freeze e roster atual. Requer quatro estados healthy posteriores ao retag observados pelo cron normal. KV é eventual e pode ser lido depois; este helper não força cron, selftest, refresh ou métricas. Resultado necessário: `PASS_CURRENT_RELEASE_PROBES_OBSERVED`.

Nenhuma mutação é repetida automaticamente após resultado desconhecido. O responsável observa o estado antes de nova ação explícita. A migration nullable e seu CHECK são aditivos e permanecem no rollback. Configuração não certifica transação real Mercado Pago/3DS, scan físico de QR, notificações de salão/garçom ou persistência de conta em produção. A reativação comercial da Design permanece pendente por decisão do usuário.

Testes de preparo atuais: **86/86**, locais, incluindo sete cenários da transição TABLE, guarda de working tree antes do merge e quatro projeções do inventário. CLI/HTTP/vars usam fixtures. Nenhuma produção foi acessada pelos testes. Node22.23.3; Railway/Cloudflare existentes são usados só pelo responsável ou agente explicitamente autorizado na operação. Não instalar/atualizar ferramentas nesta rodada.

Operação autorizada e executada em 01/10/2026: freeze final63 verificado com digest `957987ce29f1e3dad0050b8c7da105958f6b3a414ca1e51384fd02521f0eeb34`; `PAUSED_CONFIRMED` às10:49UTC (duas escritas reconhecidas, ambos os estados originais true) e `TABLE_TRUE_FIVE_CONFIRMED_NO_DEPLOY` às10:51UTC (cinco escritas skip-deploys). Os sete deployment IDs permaneceram iguais no faa96e7b. Password/wallet/OTP/canais e todos os demais valores de variáveis foram comparados em RAM e preservados; somente PUBLIC_TABLE mudou. Nenhum commit/PR/merge/deploy/Action foi realizado por esse agente. Próxima etapa depende do novo SHA merged e da autorização de rollout do responsável. Não repetir pause nem configure-table: os recibos exclusivos já confirmam os resultados.

Recibos: `round4-executor-pause-frontends-2026-10-01T10-48-55-487Z.json`, `round4-frontend-autodeploy-baseline.json` e `round4-table-flag-configure-table-2026-10-01T10-49-56-366Z.json`.
