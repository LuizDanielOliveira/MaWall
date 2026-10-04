# Offline source security — round 3, final snapshot 4

PASS at 2026-10-01T06:37:15.281Z for the exact frozen source, including the final six API lint fixes and AccountScreen copy correction. Earlier snapshots and receipts remain preserved.

- Repository: C:/Users/Luiz/Documents/GitHub/MaWall; feat/loja-app-v5; HEAD 658d0955c869b44dd3bd756aebc893a416188da2.
- Scope: 106 files / 3,466,680 bytes. Exactly 83 tracked changes plus 23 explicitly allowlisted new files; 349 unrelated untracked paths excluded. No source, index, production or fixture mutations by this scan.
- Content-set SHA256: 57f2c619322571d410c0153c8881eeef9a8d7a739be9cf555c7b899ba32cc39f.
- Semgrep 1.162.0: 95/95 JS/TS/MJS files covered, zero findings and errors. Positive control detected all six canonical rules (10 findings); negative control clean.
- TruffleHog 3.95.2: zero findings across the exact source snapshot; synthetic never-issued GitHub positive detected and negative control clean. Binary/archive provenance recorded. No detector/path suppression.
- Execution: sequential single-worker scans under WSL user/network isolation, no external validation/update/telemetry.
- Freshness: no drift in source bytes, path set, copied snapshot, HEAD, index, scanner, canonical rules or workflow. The pre-staging receipt passed; compare staged blob hashes with snapshot.json before release.

Evidence: snapshot.json, semgrep-sanitized.json, secrets-sanitized.json and freshness-and-coverage.json. Actual tool versions are recorded in ../scanner-versions.json. The prior synthetic URI test finding was handled without an exclusion; all final source scans are clean.

Limits: local offline SAST/secrets proof only. The 11 non-JS/TS files (CSS, SQL, Prisma, Markdown, JSON and WebP) are outside the six SAST rules' language coverage but are byte-hashed and included in secret-scanner input. Bitmap content has no OCR certification. This does not certify Git history, dependencies, browser behavior, real PSP flows or production. No new P0/P1 finding in this scan scope.
