import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  createCaseEvidenceDocument,
  readEvidenceDocuments,
  readScreenshotEvidence,
  writeCaseEvidence,
  writeCaseScreenshotEvidence,
  writeCaseScreenshotManifest,
} from "../lib/web-browser-quality-evidence.mjs";

const sourceSha = "a".repeat(40);
const runId = `42-3-${sourceSha}`;
// A real one-pixel PNG. These tests exercise file retention/integrity, not UI.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
);
const caseDefinition = {
  id: "desktop:/login",
  ordinal: 0,
  path: "/login",
  viewportName: "desktop",
};

async function fixture(t, { error = null } = {}) {
  const root = await mkdtemp(join(tmpdir(), "web-screenshot-evidence-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const canonicalDir = join(root, "canonical");
  const evidenceDir = `${canonicalDir}-visuals`;
  const temporary = join(root, "temporary");
  await mkdir(temporary);
  const input = { evidenceDir, runId, theme: "dark", caseDefinition };
  const screenshots = [];
  for (const name of ["desktop-login.png", "desktop-login-interaction.png"]) {
    screenshots.push(
      await writeCaseScreenshotEvidence({ ...input, name, bytes: png }),
    );
  }
  const visual = {
    screenshotPath: screenshots[0].path,
    screenshotSha256: screenshots[0].sha256,
    screenshotBytes: screenshots[0].bytes,
    interactionScreenshot: screenshots[1],
  };
  const document = createCaseEvidenceDocument({
    runId,
    theme: "dark",
    shard: { index: 1, total: 4 },
    caseDefinition,
    fingerprints: { sourceSha },
    screenshots,
    screenshotArtifact: "web-browser-quality-visuals-dark-1-42-3",
    result: { visual, failures: error ? [error.message] : [] },
    error,
  });
  await writeCaseEvidence({ evidenceDir: canonicalDir, document });
  await writeCaseScreenshotManifest({ evidenceDir, document });
  await rm(temporary, { recursive: true });
  return { canonicalDir, evidenceDir, document, screenshots };
}

test("initial and interaction PNGs survive temp cleanup in a separate attempt/theme/case artifact", async (t) => {
  const fixtureData = await fixture(t);
  const { canonicalDir, evidenceDir, screenshots } = fixtureData;
  const result = await readScreenshotEvidence({
    evidenceDir,
    runId,
    sourceSha,
  });
  assert.equal(result.screenshots.length, 2);
  assert.equal(
    result.manifests[0].artifact,
    "web-browser-quality-visuals-dark-1-42-3",
  );
  for (const image of screenshots) {
    assert.match(image.path, /^screenshots\/dark\/case-001-[a-f0-9]{12}\//);
    assert.deepEqual(await readFile(join(evidenceDir, runId, image.path)), png);
  }
  const canonical = await readEvidenceDocuments({
    evidenceDir: canonicalDir,
    runId,
  });
  assert.equal(
    canonical.documents.length,
    1,
    "Canonical GO payload still contains JSON only",
  );
  assert.equal(canonical.documents[0].document.screenshots.length, 2);
});

test("failed cases keep reviewable images without changing the failed status", async (t) => {
  const { evidenceDir } = await fixture(t, {
    error: new Error("interaction failed"),
  });
  const result = await readScreenshotEvidence({
    evidenceDir,
    runId,
    sourceSha,
  });
  assert.equal(result.manifests[0].status, "error");
  assert.equal(result.screenshots.length, 2);
});

test("reopening rejects changed bytes, missing captures and unrelated PNGs", async (t) => {
  const { evidenceDir, screenshots } = await fixture(t);
  const imagePath = join(evidenceDir, runId, screenshots[0].path);
  const changed = Buffer.from(png);
  changed[20] ^= 1;
  await writeFile(imagePath, changed);
  await assert.rejects(
    readScreenshotEvidence({ evidenceDir, runId, sourceSha }),
    /BYTES_MISMATCH/,
  );
  await rm(imagePath);
  await assert.rejects(
    readScreenshotEvidence({ evidenceDir, runId, sourceSha }),
    /BYTES_MISMATCH/,
  );
  await writeFile(imagePath, png);
  await writeFile(join(dirname(imagePath), "unclaimed.png"), png);
  await assert.rejects(
    readScreenshotEvidence({ evidenceDir, runId, sourceSha }),
    /UNREFERENCED/,
  );
});

test("identity checks prevent cross-attempt or cross-candidate image evidence", async (t) => {
  const { evidenceDir } = await fixture(t);
  await assert.rejects(
    readScreenshotEvidence({ evidenceDir, runId, sourceSha: "b".repeat(40) }),
    /IDENTITY_MISMATCH/,
  );
  await assert.rejects(
    readScreenshotEvidence({ evidenceDir, runId: "../escape", sourceSha }),
    /INVALID_RUN_ID/,
  );
  await assert.rejects(
    writeCaseScreenshotEvidence({
      evidenceDir,
      runId,
      theme: "dark",
      caseDefinition,
      name: "../outside.png",
      bytes: png,
    }),
    /NAME_INVALID/,
  );
});

test("an existing image is never silently overwritten", async (t) => {
  const { evidenceDir } = await fixture(t);
  await assert.rejects(
    writeCaseScreenshotEvidence({
      evidenceDir,
      runId,
      theme: "dark",
      caseDefinition,
      name: "desktop-login.png",
      bytes: png,
    }),
    /ALREADY_EXISTS/,
  );
});
