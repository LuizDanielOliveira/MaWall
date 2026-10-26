# Help catalog

Canonical, UI-agnostic help metadata for Restaurant OS. The contract carries
stable `pageId`, `surfaceId` and `actionId` values plus audience, permission,
feature-flag and state metadata. Content is plain text only; rendering arbitrary
HTML is not part of the model.

The current catalog is an honest structural baseline at
`42bf23b582c0a28c7c60bc0e655447f32dd8bdaa`, extended by the Marketing workspace. Structural route/surface/action
coverage is measurable, but detailed procedures remain `STRUCTURAL_ONLY` until
a named human owner reviews role-specific behavior. The generated coverage
artifact keeps that release blocker visible instead of presenting draft prose
as approved guidance.

Run from the repository root:

```text
node scripts/check-help-catalog.mjs
node scripts/check-help-catalog.mjs --require-reviewed
```

The first command checks structure and artifact drift. The second is the future
release gate and intentionally fails while human review is incomplete.
