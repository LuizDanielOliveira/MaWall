# Round3 — comandos preparados e guardas

Preparado somente fora do repositório. Nenhuma operação de produção foi executada pelo agente que preparou estes helpers. O responsável pelo release executou pause, origem, global wallet e merge separadamente. Não repetir essas etapas se os recibos já confirmam seus resultados.

Release publicado no Git: `faa96e7b6be95e2564a6faa5773dfeb48b75cae5` (PR405). O executor confirma tanto `origin/main` local quanto o SHA remoto antes da promoção.

```powershell
$taskNode = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe'
$taskExecutor = 'C:\Users\Luiz\Documents\Codex\2026-09-30\use-the-claude-design-mcp-https\work\repair-final-release\ui-round3\round3-release-executor.cjs'
$taskReleaseSha = 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5'
```

Operações independentes; cada linha é executada uma vez, após observar o resultado anterior. O default `dry-plan` não acessa rede.

```powershell
& $taskNode $taskExecutor dry-plan
& $taskNode $taskExecutor read-status $taskReleaseSha
```

`read-status` devolve `NOT_CONVERGED` enquanto os builds seguem. Metadata ausente em BUILDING/QUEUED/INITIALIZING/DEPLOYING/WAITING é marcada `TRANSITIONAL_UNAVAILABLE`; não certifica sucesso. Valores contraditórios, inclusive em um build, continuam bloqueados. O predecessor ativo é verificado separadamente. Não adicionar RELEASE_TRIGGER: os 106 arquivos já intersectam os watchPatterns dos sete serviços, documentados em `round3-watch-patterns.json`.

As etapas anteriores ao merge já executadas pelo responsável foram:

```powershell
& $taskNode $taskExecutor pause-frontends
& $taskNode $taskExecutor configure-origin
& $taskNode $taskExecutor configure-wallet-global
```

O baseline exclusivo `round3-frontend-autodeploy-baseline.json` é criado com `wx`; uma segunda pausa não o sobrescreve. A origem canônica é `https://pedir.mawall.com.br` no serviço storefront. As mudanças de origem e wallet usam a sintaxe confirmada da Railway 5.29.0:

```text
railway.exe variable set STOREFRONT_PUBLIC_ORIGIN=https://pedir.mawall.com.br -p <project-id-fixo> -e <production-id-fixo> -s <storefront-id-fixo> --skip-deploys
railway.exe variable set CUSTOMER_SAVED_CARDS_ENABLED=true -p <project-id-fixo> -e <production-id-fixo> -s <cada-um-dos-5-backends-fixos> --skip-deploys
```

O wrapper captura toda saída da CLI em memória; não imprimir mapas de variáveis. Configure-wallet verifica frontend pausado, identidade dos cinco serviços, merchant público Design com MP/chave pública presente, checksum da migration05000 e coluna de wallet por filial com DEFAULT false. OTP/SMS/table são preservados antes e após cada escrita. Global true não afirma elegibilidade da filial: a Design será habilitada pelo administrador apenas se elegível, após a migração. Prova PSP real permanece pendente, sem cobrança por estes helpers.

Os cinco backends devem publicar automaticamente após o merge. Apenas se o responsável observar um target ausente ou SKIPPED, existe o fallback explícito abaixo. SUCCESS e builds em andamento do target nunca recebem redeploy; FAILED do mesmo target exige inspeção e não é repetido automaticamente.

```powershell
& $taskNode $taskExecutor deploy-backends $taskReleaseSha
```

Após **cinco backends SUCCESS**, executar o strict. A API é o único migrador; os quatro workers aguardam o schema no predeploy. O helper exige 292 diretórios de migration, head `20261001005000_customer_persistent_identity`, checksum `60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80`, ledger/checksums estritos nos logs dos cinco deployments e fleet vivo com o mesmo SHA/schema. O schema esperado é `sha256:17582674d935604f`. Diretórios de migration ou versão de build isolados não substituem logs de strict readiness.

```powershell
& $taskNode $taskExecutor strict-schema $taskReleaseSha
```

Resultado necessário: `STRICT292_PASS`. A prova atual fica em `round3-schema-postdeploy-readonly.json`, com cópias datadas preservadas. Os recibos antigos round2 não são reutilizados. Em seguida:

```powershell
& $taskNode $taskExecutor deploy-frontends $taskReleaseSha
```

Resultado esperado: `FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED`. A promoção exige baseline pausado, origem canônica configurada, strict292 com menos de 10 minutos, IDs dos cinco deployments idênticos ao recibo e fleet fresco com até 90 segundos. Apenas storefront/web ausentes ou SKIPPED recebem deploy. Não se envia METRICS_TOKEN a nenhuma origem frontend nem a endpoints públicos.

Observar os builds e, quando os sete estiverem SUCCESS, verificar o runtime:

```powershell
& $taskNode $taskExecutor read-status $taskReleaseSha
& $taskNode $taskExecutor strict-schema $taskReleaseSha
& $taskNode $taskExecutor verify-release $taskReleaseSha
& $taskNode $taskExecutor restore-frontends $taskReleaseSha
& $taskNode $taskExecutor retag-watchdog $taskReleaseSha
```

`verify-release` exige todos os sete deployments, backend/fleet strict292, versão frontend do domínio primário e versão web no mesmo SHA. Restore é explícito e restaura somente o estado original do baseline. O retag repete a identidade remota e dos deployments imediatamente antes da única escrita no watchdog. O roster de três superfícies representa API, web e menu no mesmo SHA; seus cinco membros backend foram verificados separadamente. Um roster parcial de round2 não é aceito.

Wrangler local validado: 4.131.1. Config fixa `services/external-watchdog/wrangler.jsonc`, Worker `mawall-external-watchdog`, ambiente production, `keep_vars=true`. O wrapper usa `deploy --tag <SHA> --var WATCHDOG_RELEASE_ROSTER:<roster-fechado>` e captura stdout/stderr em memória. Após `WHOLE_RELEASE_RETAGGED_PROBES_PENDING`, copiar apenas o `retagStartedAt` do recibo para a leitura somente de KV:

```powershell
$taskWatchdogReader = 'C:\Users\Luiz\Documents\Codex\2026-09-30\use-the-claude-design-mcp-https\work\repair-final-release\ui-round3\round3-watchdog-readonly.cjs'
& $taskNode $taskWatchdogReader read-status $taskReleaseSha '<retagStartedAt-UTC-do-recibo>'
```

Resultado necessário: `PASS_CURRENT_RELEASE_PROBES_OBSERVED`, com roster corrente e quatro observações healthy posteriores ao retag. KV tem propagação eventual; um resultado incompleto pode ser lido novamente mais tarde. O helper não chama `/metrics`, não faz selftest de escrita e não força cron ou refresh.

Nenhuma escrita é repetida automaticamente após timeout, ausência de acknowledgement ou falha. O estado remoto é observado antes de qualquer tentativa explícita. Não apagar o baseline, não restaurar triggers automaticamente, não sobrescrever round2, não alterar SQL/fontes para corrigir metadados temporários. Se o strict envelhecer durante a espera, executar novamente somente a leitura strict antes da próxima promoção.

Dependências: Node 22.23.3; Railway CLI existente e sessão autorizada; Wrangler instalado no workspace do watchdog e sessão Cloudflare autorizada; helpers `round3-frontend-rollout.cjs`, `round3-schema-postdeploy-readonly.cjs`, `round3-schema-contract.json`; `security-final4/snapshot.json` e `round3-watch-patterns.json`; leitor auditado `work/wave5-watchdog-state-readonly.cjs`. Não instalar nem atualizar ferramentas durante este release.

Testes de preparo: 67/67 (12 frontend, 34 strict292, 17 central e 4 wrapper watchdog), além dos 9 testes de projeção do inventário. Todos locais, sem mutações de produção.
