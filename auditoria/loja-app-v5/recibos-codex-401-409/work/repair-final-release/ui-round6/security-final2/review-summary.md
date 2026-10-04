# Round6 final local source security receipt

PASS at 2026-10-01T13:00:12.571Z.

Snapshot: 4f2b6408e254806240c054a8a2ca34ef7272b6868addc8c020da2e8d61bef7fe
Base HEAD: 7078515e6621347068eb719ffef06ce1af563a75
Branch: feat/loja-app-v5

Scope: exactly eight files, 234,304 bytes. Seven tracked modifications and the explicitly reviewed new AuthProvider regression test are included. The 349 historical untracked files are excluded.

This snapshot includes the final menu correction for announcing consecutive removals with identical product names. App.tsx is SHA199b0a7332f6c1146611d22c4753e07e6fb4d1ab8f4c06499f57378d473522ce and catalog-navigation.behavior.test.ts is SHA3e940679f1a6dd23539f13751f48a80c66e430e0bbdf0af9a3209441ff02b96c.

Semgrep 1.162.0 covered all seven JavaScript/TypeScript files with zero findings or scanner errors. Six canonical positive rule canaries and the negative fixture passed. The release marker Markdown is outside JavaScript SAST coverage.

TruffleHog 3.95.2 scanned the full eight-file isolated snapshot with zero findings. Its positive synthetic Github canary and negative fixture passed; verified local archive and binary provenance matched. Both installed detector versions were independently confirmed during this round.

Both scanners ran in isolated WSL user/network namespaces, with provider verification, updates and metrics disabled. The final freshness check confirmed working-tree bytes, snapshot bytes, path set, HEAD, index, rules, workflow and scanner unchanged. Coverage is 7/7 applicable sources, with no missing file.

The AuthProvider patch received independent peer review without blocking findings and 19/19 real-provider behavioral regressions passed. Additional authorization, cookie and support-session compatibility tests passed 32/32. The provider implementation, React, transition state, query isolation and QueryClient are real; the HTTP boundary uses synthetic actors and responses.

Auth source SHA347ef04882b9e48daf4afb2026df2ddce6a476e6bbc4c61af7de9061659b312c and new test SHA71ac1c6d934479efdc0da9edcb62c6f5f520cab279c1459540c9577f79226981 match this snapshot. Build and focused ESLint passed; final release build/freeze and production reload proof belong to root.

No Git mutation, production action, Git history scan, dependency advisory audit or production authentication certification is asserted. A subsequent source edit would invalidate this final receipt for current bytes.
