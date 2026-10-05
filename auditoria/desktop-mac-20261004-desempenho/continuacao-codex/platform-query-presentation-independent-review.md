# Platform read presentation — independent review and fixture handoff

2026-10-05. Static review passed for original pending patch b587502238b85efb77a870b31275d1a7d290c02ebbfacef43e79027f02d8c225. No tests, builds or browsers were run by this reviewer.

The installed TanStack 5.102.8 implementation retains errorUpdatedAt when a no-data retry becomes pending; success sets isSuccess while retaining history, and cancellation with revert restores the preceding snapshot. The helper keeps a known failure until success without changing query state. Its three callers have no placeholder/initial-data policy. Query keys/options, fetching cadence, cached data, ranking, commercial Date.now calculations, mutations and the super-admin gate remain unchanged. An unread failure keeps the existing unknown/error presentation and outranks a healthy verdict. Cached-data refetch failures remain failures even when values are still cached.

Final pending test sources (also matched to root's product copies by SHA256):

- platform-read-presentation.behavior.test.mjs — 184737697841be471484f3b7c3a104cc0a7bda1b9ce1d5021fa3aaa5b350c4c5. Six cases use real QueryObserver and the real helper/verdict: first load, retry/503, cache/refetch, error-success-error, key/reset isolation, cancel/revert and late aborted results.
- platform-read-presentation-page.behavior.test.mjs.pending — f88dc8c17664fb95574dca014c0d18084f80533f17be7450a000312a8e2afeb2. Four cases render actual PlatformAccountsPage with actual helper/verdict and real QueryObserver snapshots. Each of the three independent read failures persists through pending retry and cancel without pulsing skeletons or false calm, and confirmed success clears it. The fourth preserves the denied console and disabled reads. Inert leaf chrome and query hooks are explicit seams; SSR does not run sockets, timers, WebGL or mutation callbacks. This is presentation evidence only, not browser animation or endpoint authorization evidence.

Root integrated original patch and copied the final tests before the aggregate apply check. Aggregate platform-query-presentation-v2.pending.patch SHA256 9f52a855590d56a1457a9c2770b2527c50b7306039ebf784c53dd7c073e83628 is a receipt of the original plus tests; do not reapply. Its check correctly failed against already-integrated files, so no aggregate apply PASS is claimed. Original patch apply PASS belongs to root's earlier check.

Suggested focused run from repository root with the pinned Node runtime:

    C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe --test restaurant-os/apps/web/src/lib/platform-read-presentation.behavior.test.mjs restaurant-os/apps/web/src/lib/platform-read-presentation-page.behavior.test.mjs restaurant-os/apps/web/src/lib/platform-overview-verdict.test.mjs

First-ever paused/cancelled fetches without history retain the previous isLoading semantics; this narrow correction does not claim to redesign offline loading. Native idle/CPU/render acceptance still requires root's measurement.
