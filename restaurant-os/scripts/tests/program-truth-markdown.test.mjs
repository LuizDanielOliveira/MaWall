import assert from "node:assert/strict";
import test from "node:test";

import { programTruthMetadata } from "../lib/program-truth-markdown.mjs";

const metadataLines = [
  "# Estado atual",
  "",
  "```yaml",
  "baseline_sha: 5ac213f1a2deb30b6a6dc5b76ba823e427545434",
  "generated_at: '2026-08-20'",
  'derived_digest: "164e59c5bed6f952"',
  "```",
  "",
];

test("metadados do Program Truth sao identicos em LF e CRLF", () => {
  for (const eol of ["\n", "\r\n"]) {
    const document = metadataLines.join(eol);
    assert.equal(
      programTruthMetadata(document, "baseline_sha"),
      "5ac213f1a2deb30b6a6dc5b76ba823e427545434",
    );
    assert.equal(programTruthMetadata(document, "generated_at"), "2026-08-20");
    assert.equal(
      programTruthMetadata(document, "derived_digest"),
      "164e59c5bed6f952",
    );
  }
});

test("chave ausente ou documento sem cerca yaml continuam invalidos", () => {
  assert.equal(
    programTruthMetadata(metadataLines.join("\n"), "blockers_total"),
    null,
  );
  assert.equal(
    programTruthMetadata("baseline_sha: abc\n", "baseline_sha"),
    null,
  );
});
