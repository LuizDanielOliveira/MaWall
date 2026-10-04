# Round5 local source security receipt

Status: PASS at 2026-10-01T11:50:07.312Z.

Snapshot: fa8731b9036872186ab0e0c2aca8e3f9ec2353676ebdb446e115769a5c120b76
Base HEAD: 35d1815fbd537c2f558a7761aa500e244e215344
Branch: feat/loja-app-v5

Scope: exactly two tracked files, 52,390 bytes:

- restaurant-os/apps/web/src/components/menu/menu-workspace.css
- restaurant-os/deploy/railway/RELEASE_TRIGGER.md

TruffleHog 3.95.2: zero source findings. Positive synthetic Github canary and negative fixture passed; local binary/archive provenance matched.

Semgrep 1.162.0: zero applicable JavaScript/TypeScript files in this CSS and Markdown patch. Six canonical rule canaries matched, the negative fixture was clean, and the scanner returned no errors. This is detector/canary proof; CSS and Markdown do not receive JS SAST coverage.

Both scans ran in WSL user and network namespaces, with verification/update/metrics disabled. Freshness checks confirmed exact working-tree bytes, snapshot, path set, HEAD, index, rules, workflow and scanner unchanged.

The 349 historical untracked files remain outside the snapshot. No stage/commit/deploy, Git history scan, dependency advisory audit or production/provider certification is asserted.

Responsive UI proof belongs to root CUA: real ProductInspector/GroupsPanel fixture at 811x884, 903x884 and 375x600; pointer checkbox interaction passed. Primary production mutation is outside this fixture proof.
