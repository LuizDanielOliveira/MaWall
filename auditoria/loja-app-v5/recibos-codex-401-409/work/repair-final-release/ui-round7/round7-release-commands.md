Round7 helpers are local preparation only, based on SHA93a5a9d9cc9546ce701c4a2286290c59fffc3968 and schema293. No old receipt, freeze or baseline was copied. Root owns the final source scope, source freeze, Git, PR and merge. The owner-proposed path list is informational and cannot drive the freeze.

Root creates `round7-new-source-scope.json` only after final owner/security/browser checks. Required fields are `baseSha`, `expectedPaths`, and `newFiles`. All actual tracked changes plus explicitly named new files must equal the final expected list. No fixed path count is assumed, and historical untracked files are never inferred as source.

Use pinned Node22.23.3 and these local commands only after the root supplies its final manifest:

```powershell
$taskNode = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$taskRound7 = 'C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/ui-round7'
$taskExecutor = Join-Path $taskRound7 'round7-release-executor.cjs'
& $taskNode (Join-Path $taskRound7 'round7-source-freeze.cjs') freeze (Join-Path $taskRound7 'round7-new-source-scope.json')
& $taskNode (Join-Path $taskRound7 'build-release-blueprint.mjs')
& $taskNode $taskExecutor dry-plan
```

Remote mutation requires explicit root operational authorization after the final freeze. Run a fresh readonly preflight before pausing only the two frontends into the NEW exclusive baseline. TABLE/password/wallet remain true on all five backends; OTP remains false and no SMS/WhatsApp channel is enabled. Do not rewrite flags.

```powershell
& $taskNode (Join-Path $taskRound7 'round7-premerge-readonly.cjs')
& $taskNode $taskExecutor pause-frontends
```

After root merges and supplies the final SHA40, observe all five automatic backend builds. Fallback `deploy-backends` only if missing/SKIPPED; do not redeploy SUCCESS or in-progress, inspect FAILED. Then require strict293 and central frontend promotion:

```powershell
$taskTarget = '<root-authorized-final-SHA40>'
& $taskNode $taskExecutor read-status $taskTarget
& $taskNode (Join-Path $taskRound7 'round7-build-observation.cjs') $taskTarget backends
& $taskNode $taskExecutor strict-schema $taskTarget
& $taskNode $taskExecutor deploy-frontends $taskTarget
```

FLEET_NOT_READY is an incomplete readonly observation; await convergence without bypass or redeploy. Standalone frontend promotion is rejected. Never repeat a mutation with unknown outcome. Source/inventory/variable reads use30 seconds; mutation command limits remain unchanged.

Once both frontends and five backends are SUCCESS at target:

```powershell
& $taskNode $taskExecutor strict-schema $taskTarget
& $taskNode $taskExecutor verify-release $taskTarget
& $taskNode $taskExecutor restore-frontends $taskTarget
& $taskNode $taskExecutor retag-watchdog $taskTarget
& $taskNode (Join-Path $taskRound7 'round7-watchdog-readonly.cjs') read-status $taskTarget '<acknowledged-round7-retagStartedAt-UTC>'
```

Require strict293/current IDs/fresh fleet, seven same-SHA versions, exact original restores, a single acknowledged watchdog retag and four healthy normal post-retag probes plus the current roster. Preserve keep_vars. API/fleet cadence is five minutes; admin/menu is fifteen. No forced cron, alert, metrics, secret rotation, manual workflow dispatch or rerun. Automatic deployment_status records are not successful CI proof. Stop writes on guard failure and resolve paused frontends explicitly with root.
