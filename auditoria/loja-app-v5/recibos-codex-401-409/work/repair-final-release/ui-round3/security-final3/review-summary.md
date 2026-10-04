# Offline source security — round 3 final

Final local result: PASS, checked 2026-10-01T06:32:26.915Z.

- Checkout: C:/Users/Luiz/Documents/GitHub/MaWall; branch feat/loja-app-v5; HEAD 658d0955c869b44dd3bd756aebc893a416188da2.
- Exact snapshot: 106 files, 3,466,284 bytes (83 tracked changes plus 23 explicitly allowed new source, migration, document and artwork paths). The 349 unrelated historical untracked paths were excluded and not touched. No staging, commits, production operations or fixture changes by this audit.
- Content-set SHA256: 286b892fd521eee6abf0fcd76bb9d097e55c328a5b14ab01c60d2c908f4e26cd.
- Semgrep 1.162.0: 95/95 JS/TS/MJS source files covered, zero findings and zero parse/scan errors. Positive control: all six canonical rules detected (10 findings). Negative control: clean. Canonical rules and workflow unchanged.
- TruffleHog 3.95.2: exact snapshot input, zero secret findings. Synthetic never-issued GitHub control detected; negative control clean. Verified archive and binary hashes are recorded in snapshot.json. No detector or path suppression.
- Offline isolation: scanners executed sequentially with one worker in WSL unshare user/network namespaces; telemetry, version checks, updates and remote verification disabled. Actual versions were independently recorded in ../scanner-versions.json.
- Freshness: zero changed files; exact path set, snapshot bytes, working tree bytes, HEAD, index, scanner, rules and workflow unchanged at completion. This is a pre-staging proof; compare staged blob hashes to snapshot.json before release.

The first snapshot under ../security is preserved: it reported a synthetic test URL and a declared retention-version drift. The source owner retained the upstream-userinfo rejection test while constructing its synthetic URL explicitly, with no operational credentials. Snapshot 2 passed and is preserved under ../security-final2. Snapshot 3 additionally includes the final checkout canonical-contact fix, its regression tests and the completed audit document; all scans were repeated for the whole exact snapshot.

The dedicated checkout continuity file passed 8/8 tests, including account-ready versus stale device contact, cold account restoration without remounting the form, canonical phone submission, and proof renewal preserving the optional name edited for this order. The receipt is ../checkout-canonical-contact-regression.log. This does not replace the root's broader build/browser evidence.

Limits: local static analysis only, not production, PSP, browser, full Git-history or dependency certification. The 11 remaining files (CSS, SQL, Prisma, Markdown, JSON and WebP) are outside the six Semgrep rules' language coverage; their bytes were included in the secret-scanner input and snapshot hashes. The bitmap was not OCR-audited. External secret validity was deliberately not checked.

Machine-readable evidence: snapshot.json; semgrep-sanitized.json; secrets-sanitized.json; freshness-and-coverage.json. No P0/P1 security finding remains in this scanner scope.
