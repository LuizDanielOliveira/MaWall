# Round6 — restored admin session and removal notice

Preparation is local only. Prior releases and receipts under ui-round4 and ui-round5 remain immutable. Base is `7078515e6621347068eb719ffef06ce1af563a75`; schema contract remains293. Expected scope is seven tracked paths plus the explicitly named new auth test in `round6-new-source-scope.json`. Root owns source freeze, Git, PR and merge. No remote mutation until root explicitly authorizes after the final freeze/security/browser gates.

```powershell
$taskNode = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$taskRound6 = 'C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/ui-round6'
$taskExecutor = Join-Path $taskRound6 'round6-release-executor.cjs'
```

Root emits the new exclusive eight-file source freeze only after final source QA/security:

```powershell
& $taskNode (Join-Path $taskRound6 'round6-source-freeze.cjs') freeze (Join-Path $taskRound6 'round6-new-source-scope.json')
& $taskNode (Join-Path $taskRound6 'build-release-blueprint.mjs')
& $taskNode $taskExecutor dry-plan
```

Require FROZEN/count8/allSevenMatched and the exact expected paths. Freeze binds source bytes, Git blobs, ten manifest/watchdog inputs and the unchanged293 schema. Preserve349 historical untracked files; do not stage-all. Preparation scripts are one-shot and must not overwrite existing helpers or copy old freeze/baseline/receipts.

After explicit root operational authorization, perform fresh readonly preflight and then pause only menu/web into the NEW exclusive round6 baseline:

```powershell
& $taskNode (Join-Path $taskRound6 'round6-premerge-readonly.cjs')
& $taskNode $taskExecutor pause-frontends
```

Require PREMERGE_READONLY_READY with HEAD/local/remote main stillbase707, exact working freeze, seven current predecessor SUCCESS707, fleet293 and original autodeploy true2. Flags are verified unchanged in all five backends: TABLE/password/wallet true; OTP false; channel does not enable SMS/WhatsApp. No configure-table/wallet/origin commands or variable rewrites.

Root commits only the eight frozen paths, creates and merges the PR, then authorizes the final SHA40:

```powershell
$taskTarget = '<root-authorized-final-SHA40>'
& $taskNode $taskExecutor read-status $taskTarget
& $taskNode (Join-Path $taskRound6 'round6-build-observation.cjs') $taskTarget backends
```

Observe five automatic backend deployments caused by RELEASE_TRIGGER. Do not deploy over SUCCESS or in-progress; inspect FAILED. Authorized fallback only for missing/SKIPPED:

```powershell
& $taskNode $taskExecutor deploy-backends $taskTarget
```

After all five current deployments are SUCCESS at target:

```powershell
& $taskNode $taskExecutor strict-schema $taskTarget
& $taskNode $taskExecutor deploy-frontends $taskTarget
```

Require STRICT293_PASS with seven reviewed checksums, current five Onda2/Onda3 strict logs and fresh fleet. Count293 denotes the source contract; do not claim a direct database migration count. A temporary FLEET_NOT_READY is a readonly observation gap: no frontend promotion or bypass until it passes. Frontend promotion is central-only, requires the paused new baseline and fresh strict proof, and must not be retried after an unknown write outcome.

Once both frontends and all five backends are SUCCESS at the same target:

```powershell
& $taskNode $taskExecutor strict-schema $taskTarget
& $taskNode $taskExecutor verify-release $taskTarget
& $taskNode $taskExecutor restore-frontends $taskTarget
& $taskNode $taskExecutor retag-watchdog $taskTarget
```

Require STRICT293_PASS, WHOLE_SEVEN_STRICT293_RUNTIME_PASS, ORIGINAL_AUTODEPLOY_RESTORED and WHOLE_RELEASE_RETAGGED_PROBES_PENDING. Restore the exact two original baseline states. Retag once with all three public surface identities, unchanged secrets and keep_vars=true. Guard failure stops further writes; no blind restore/retry. Resolve any remaining frontend pause explicitly with root.

Use only the retagStartedAt from this round's acknowledged receipt:

```powershell
& $taskNode (Join-Path $taskRound6 'round6-watchdog-readonly.cjs') read-status $taskTarget '<round6-retagStartedAt-UTC>'
```

Require PASS_CURRENT_RELEASE_PROBES_OBSERVED: current roster plus four healthy states observed after the new retag. Wait for normal cron and KV propagation, five-minute API/fleet cadence and fifteen-minute web/menu cadence. No forced cron/selftest/refresh/alerts/metrics. Root performs authenticated restore/public cart production QA separately. Do not manually dispatch or rerun Actions; automatic deployment_status events are distinct evidence and are not successful CI proof.
