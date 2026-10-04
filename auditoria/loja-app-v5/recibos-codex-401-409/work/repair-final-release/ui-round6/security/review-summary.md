# Round6 initial local source security receipt

Initial snapshot PASS at 2026-10-01T12:51:21.680Z. This receipt is historical: root announced a subsequent menu accessibility correction. It must not authorize the final freeze; capture and scan a new snapshot after the menu bytes settle.

Snapshot: a3f61aad73bc3dc68c7fa5c3fdaa2d6971230705156d84ebc28f17e1fe2ef1bf
Base HEAD: 7078515e6621347068eb719ffef06ce1af563a75

Scope: exactly eight files, 226,909 bytes: seven tracked modifications plus the explicitly reviewed new AuthProvider behavioral test. The 349 historical untracked files are excluded.

Semgrep 1.162.0 covered all seven JavaScript/TypeScript files with zero findings or scanner errors. Six canonical positive rule canaries and the negative fixture passed. The release marker Markdown is outside JavaScript SAST coverage.

TruffleHog 3.95.2 scanned the full eight-file isolated snapshot with zero findings. Its positive synthetic Github canary and negative fixture passed; verified local archive and binary provenance matched.

Both scanners ran in isolated WSL user/network namespaces with provider verification, updates and metrics disabled. The initial freshness check confirmed snapshot bytes, working-tree bytes, path set, HEAD, index, rules, workflow and scanner unchanged at that time.

No Git mutation, production action, Git history scan, dependency advisory audit or production authentication certification is asserted.
