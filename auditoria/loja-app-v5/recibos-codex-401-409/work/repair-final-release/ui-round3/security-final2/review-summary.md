# Offline source security — round 3, snapshot 2

This receipt covers the bytes captured at 2026-10-01T06:28Z, before the subsequent checkout contact-restoration fix. It is preserved as historical evidence; release freshness must use the later snapshot.

- Checkout: C:/Users/Luiz/Documents/GitHub/MaWall, feat/loja-app-v5, HEAD 658d0955c869b44dd3bd756aebc893a416188da2.
- Exact scope: 106 files (83 tracked changes + 23 explicitly allowed new sources, migration, document and local artwork); 349 historical untracked paths excluded. No index mutation.
- Content-set SHA256: b2c726f6c84d3e0591bf17350dfb3676b5ec4ee3d9d0ccf3599faba89addac6e.
- Semgrep 1.162.0: 95/95 JavaScript/TypeScript/MJS files scanned, zero findings/errors; positive control detected all six canonical rules, negative control clean. Rules unchanged.
- TruffleHog 3.95.2: exact snapshot supplied, zero findings; synthetic never-issued GitHub control detected, negative control clean. No exclusions or detector weakening.
- Both scanners ran sequentially with one worker inside an isolated WSL network namespace; external secret verification, updates and telemetry disabled.
- Freshness at 06:28:44Z passed: working bytes, paths, HEAD, index, rules, workflow, scanner and copied snapshot were unchanged.

The first snapshot remains under ../security. It detected a synthetic userinfo URL in the proxy rejection test and then the declared retention-version drift. The source owner rewrote only the synthetic URL construction, retaining the rejection behavior; no real secret was exposed or externally verified.

Limits: local static proof only; not a full Git-history, dependency, production, PSP or browser audit. CSS, SQL, Prisma, Markdown, JSON and bitmap assets are outside these SAST rule languages. Their bytes are included in the snapshot and secret-scanner input; the bitmap is not OCR-certified. See snapshot.json, semgrep-sanitized.json, secrets-sanitized.json and freshness-and-coverage.json for machine-readable evidence.
