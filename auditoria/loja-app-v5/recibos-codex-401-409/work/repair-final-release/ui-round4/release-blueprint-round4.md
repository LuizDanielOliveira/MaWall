# Round4 — plano preparado localmente

Nenhuma leitura externa ou alteração de produção foi feita nesta preparação. O SHA final ainda será registrado pelo responsável. A origem de revisão é `faa96e7b6be95e2564a6faa5773dfeb48b75cae5`.

Schema atual: **293** migrations, head `20261001010000_loyalty_teaser_presentation`, fingerprint `sha256:d15736d98c1dd728`, checksum SQL `f3d91f3ab53b805de2ac71be5e6dd2b3c0b7d6681d27c20bfd2cad0f24e93a0e`. Freeze: FROZEN.

1. Complete local UI/security/tenant checks and browser QA; record explicit new source files. Freeze tracked diff from base faa plus ONLY those files. Preserve historical untracked files; do not stage-all.

2. Pause only storefront and web with a fresh round4 exclusive baseline. Do not copy a round3 baseline or receipts. Root coordinates authorized TABLE flag activation consistently on five backends, preserving password/wallet true and OTP false.

3. Commit and merge reviewed frozen bytes externally; record final SHA40. All seven application services target that exact SHA. Executor checks local origin/main, remote main, frozen bytes, target blobs, full changed-file scope, manifests and watchdog input identities.

4. Observe automatic five-backend deployments. Exact-SHA fallback is allowed only for missing/SKIPPED target. SUCCESS/in-progress are not redeployed; failed target needs inspection, and unknown write outcome is never retried automatically.

5. API alone runs prisma migrate deploy; workers wait strict schema before startup. Require all 293 migrations with head010000 checksum and strict Onda2/Onda3 readiness in logs of the five exact deployment IDs, plus fresh live fleet schema/SHA.

6. Only central executor promotes storefront/web after fresh strict293 receipt, whole-backend matching flags, fleet age<=90sec and paused round4 baseline. The frontend helper rejects standalone promotion.

7. Require seven SUCCESS target deployments, API/fleet matching exact schema and both public runtime version manifests matching the final SHA. Refresh strict proof if older than ten minutes.

8. Restore exactly the original two frontend auto-deploy states explicitly. Retag existing watchdog once using the full release roster only after all seven runtime identities are proven; preserve keep_vars and secrets.

9. Read normal cron KV after retag, using one unique round4 receipt bound to frozen strict293 source and all seven services. Require four healthy observations after retag; no forced cron/selftest/metrics writes.

10. Root verifies Design storefront settings, publishes paused test builders only after the new menu is live, and verifies actual QR table/session flow, checkout/payment UI, Club editor and persistent account in browser.

- No production inventory was read by this preparation; prior round3 deployment status is historical, not current proof.
- This preparation does not mutate Railway, Cloudflare, PostgreSQL production or customer/restaurant data.
- Payment configuration/UI is distinct from real PSP/card/3DS approval. Physical QR scan, authenticated salon/waiter notification and live Club save require root browser proof.
- Design billing reactivation remains deferred by the user.
