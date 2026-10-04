# Round5 — inspector CSS follow-up

Base: 35d1815fbd537c2f558a7761aa500e244e215344. Delta: the two reviewed tracked files. Schema293 stays unchanged. Freeze: PENDING_FINAL_SOURCE_FREEZE. No production mutation in preparation.

1. Root completes CSS pointer/keyboard/rail regression QA and two-file offline security scan; menu/backend sources and schema stay unchanged.

2. Root emits a new exclusive freeze from base35d for exactly CSS + RELEASE_TRIGGER, with newFiles=[]. Verify current bytes and ten shared manifest/watchdog inputs. Preserve all historical untracked work and ui-round4 receipts.

3. Build this blueprint and dry-plan again after freeze. Observe seven healthy predecessor deployments and autodeploy=true originals. Pause only menu/web into a new round5 baseline; do not copy an earlier baseline.

4. Root commits the two reviewed files and merges externally. Verify exact final SHA, remote/main, changed-file scope and every frozen Git blob. No Actions.

5. Observe five automatic backend builds caused by RELEASE_TRIGGER. No redeploy for existing target SUCCESS or in-progress. Fallback exact-SHA deploy only for target missing/SKIPPED. Unknown write outcome stops without retry.

6. Require fresh strict293 receipt on the five exact target deployment IDs: reviewed seven required migration checksums, Onda2/Onda3 strict logs and fresh fleet. API is the only migrator; workers wait strict.

7. Promote menu/web only through the central executor after strict293, fresh fleet, unchanged flags, canonical public origin and paused round5 baseline. Standalone frontend promotion is rejected.

8. Require seven SUCCESS and target public version manifests; restore exactly both original autodeploy states. Retag the existing watchdog once with all three service identities at target, preserving keep_vars and secrets.

9. Observe four healthy post-retag states through normal cron/KV. API/fleet cadence5min and admin/menu cadence15min; KV may propagate later. Do not force cron, selftest, refresh, alerts or metrics.

10. Root verifies the inspector and existing published test catalog/QR configuration in the real browser after the new web runtime is live.
