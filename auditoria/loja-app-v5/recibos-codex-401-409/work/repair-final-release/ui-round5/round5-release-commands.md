# Round5 — CSS inspector, release separado

Release anterior concluído e preservado em `../ui-round4/round4-production-rollout-receipt.json`: target `35d1815fbd537c2f558a7761aa500e244e215344`, sete SUCCESS/strict293/runtimes, autodeploy original true nos dois frontends, watchdog versão `25ad4c5a-3386-4cfa-b11c-30f0bd9f11b9`, quatro sondas healthy pós-retag observadas em 01/10 às 11:33:11 UTC. Não sobrescrever nem reutilizar seus recibos/freeze/baseline.

O novo delta tem exatamente os dois arquivos tracked: `restaurant-os/apps/web/src/components/menu/menu-workspace.css` e `restaurant-os/deploy/railway/RELEASE_TRIGGER.md`. Os 63 arquivos de produto já estão no commit base; `round5-new-source-scope.json` usa base35d e `newFiles: []`. O marker revisado toca os sete watchPatterns e garante roster completo no SHA futuro; CSS isolado seria reprovado pela guarda de roster.

```powershell
$taskNode = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$taskRound5 = 'C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/ui-round5'
$taskExecutor = Join-Path $taskRound5 'round5-release-executor.cjs'
```

Preparação local PASS: 75/75 testes dos cinco helpers core/source, contrato293 com sete checksums revisados, blueprint preparado e dry-plan sem rede. Nenhum baseline ou freeze anterior foi copiado. Ainda falta o freeze definitivo após QA/security do responsável. Não usar `prepare-round5-release.mjs` novamente: a criação exclusiva já ocorreu e uma repetição será rejeitada.

Após QA e scanner dos dois arquivos, o responsável cria o freeze **uma vez**, sem mudar o índice:

```powershell
& $taskNode (Join-Path $taskRound5 'round5-source-freeze.cjs') freeze (Join-Path $taskRound5 'round5-new-source-scope.json')
& $taskNode (Join-Path $taskRound5 'build-release-blueprint.mjs')
& $taskNode $taskExecutor dry-plan
```

O resultado necessário é FROZEN/count2/allSevenMatched. O blueprint após freeze tem nome `release-blueprint-round5-frozen-<UTC>.json`; o preparado com PENDING permanece histórico. Executores recusam qualquer byte/blobs/input ou scope alterado após freeze. HEAD deve continuar na base35d durante a criação. Preservar 349 untracked históricos; nunca stage-all.

Depois da autorização operacional explícita do responsável, capturar novo baseline round5 e pausar somente menu/web antes do commit/merge:

```powershell
& $taskNode (Join-Path $taskRound5 'round5-premerge-readonly.cjs')
& $taskNode $taskExecutor pause-frontends
```

O preflight deve retornar PREMERGE_READONLY_READY antes da pausa: working bytes do freeze2 intactos, sete predecessores SUCCESS35d, fleet293 fresco, autodeploy atual true2 e flags preservadas em todos os cinco processos. O read-status central não serve antes do merge porque o SHA base35d ainda não contém o delta congelado2. O baseline é exclusivo, local ao novo diretório, e guarda os originais atuais. Não repetir pausa nem sobrescrever baseline. Não executar configure-table, configure-wallet ou configure-origin: as flags atuais são somente verificadas nos cinco backends (`PUBLIC_TABLE`, senha e wallet true; OTP false/canal sem SMS ou WhatsApp).

O responsável faz commit/PR/merge externamente e registra o SHA40 final. Nenhuma Action será disparada. Após autorização de rollout:

```powershell
$taskTarget = '<SHA40-final-merged-revisado>'
& $taskNode $taskExecutor read-status $taskTarget
```

Observar os cinco builds automáticos do marker. Fallback apenas se target ausente/SKIPPED; SUCCESS e in-progress não recebem redeploy, FAILED precisa de inspeção. Se necessário e autorizado:

```powershell
& $taskNode $taskExecutor deploy-backends $taskTarget
```

Depois de cinco SUCCESS do target, strict293 e promoção central:

```powershell
& $taskNode $taskExecutor strict-schema $taskTarget
& $taskNode $taskExecutor deploy-frontends $taskTarget
```

Strict exige ledger dos sete checksums revisados, Onda2/Onda3 strict em logs dos cinco IDs exatos e fleet fresco. Count293 é o contrato/source; não representa uma consulta direta à contagem do banco. Fleet temporariamente indisponível é pendência de leitura, sem bypass/promoção. Nenhum comando de migração manual ou token fora da RAM.

Quando os sete forem SUCCESS:

```powershell
& $taskNode $taskExecutor strict-schema $taskTarget
& $taskNode $taskExecutor verify-release $taskTarget
& $taskNode $taskExecutor restore-frontends $taskTarget
& $taskNode $taskExecutor retag-watchdog $taskTarget
```

Resultados necessários: STRICT293_PASS, WHOLE_SEVEN_STRICT293_RUNTIME_PASS, ORIGINAL_AUTODEPLOY_RESTORED e WHOLE_RELEASE_RETAGGED_PROBES_PENDING. Restore preserva os originais do novo baseline. Retag é único, sete IDs atuais, roster3 completo, fleet<=90seg e keep_vars=true. Qualquer escrita com outcome desconhecido requer observação; não repetir automaticamente nem fazer rollback cego.

Usar só o horário `retagStartedAt` do novo recibo:

```powershell
& $taskNode (Join-Path $taskRound5 'round5-watchdog-readonly.cjs') read-status $taskTarget '<retagStartedAt-UTC>'
```

Resultado final: PASS_CURRENT_RELEASE_PROBES_OBSERVED. Cron normal a cada5min; sondas de API/fleet a cada5min e de admin/menu a cada15min. Esperar execução e propagação KV, sem forçar cron/selftest/refresh/alertas. Root verifica depois o clique dos grupos/rail, catálogo e configurações reais no navegador. Este release de CSS não certifica PSP/3DS, scan físico de QR ou notificações financeiras/salão/garçom.
