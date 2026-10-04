# Staging handoff — exact final4 snapshot

The helper reads the repository only; it never runs git add, commits, writes Git objects or modifies source. It writes its manifest/proof files only in this external evidence folder.

Prepare has passed: all 106 working files still match the scanner snapshot, branch feat/loja-app-v5 / HEAD 658d0955c869b44dd3bd756aebc893a416188da2, no staged delta. The NUL file uses literal pathspecs for exactly those 106 paths. The 349 unrelated historical untracked paths and root pnpm-lock.yaml are excluded.

Run from PowerShell. Only the root agent executes the staging command:

```powershell
& 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe' 'C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/ui-round3/stage-final4.cjs' prepare
```

Only after exit 0:

```powershell
git -C 'C:/Users/Luiz/Documents/GitHub/MaWall' add --pathspec-from-file='C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/ui-round3/security-final4/stage-pathspec.nul' --pathspec-file-nul
```

Only after staging succeeds, read-only verification:

```powershell
& 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe' 'C:/Users/Luiz/Documents/Codex/2026-09-30/use-the-claude-design-mcp-https/work/repair-final-release/ui-round3/stage-final4.cjs' verify-index
```

The verifier requires exactly the approved 106 changed index paths and all working hashes unchanged. It compares staged blob IDs and SHA256 against git hash-object --path normalization under current attributes, allows only unchanged bytes or CRLF-to-LF text conversion, requires byte-exact WebP, checks file modes, and preserves the exact excluded-untracked path set. Non-EOL filters/encodings fail closed. The current prepare receipt has zero CRLF conversions because all approved source bytes already match their expected Git blobs.

Results: stage-working-proof.json before staging; staged-blobs-proof.json after verification. The preparation receipt binds the helper and pathspec hashes, snapshot set and expected normalized blob hashes. If any check fails, stop; do not extend the manifest or suppress the mismatch.
