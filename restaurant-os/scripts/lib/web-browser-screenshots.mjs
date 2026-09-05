import { createHash } from "node:crypto";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function caseScreenshotDirectory(document) {
  if (
    !["light", "dark"].includes(document.theme) ||
    !Number.isSafeInteger(document.case?.ordinal) ||
    document.case.ordinal < 0 ||
    typeof document.case?.id !== "string" ||
    !document.case.id
  )
    throw new Error("WEB_BROWSER_SCREENSHOT_CASE_INVALID");
  const ordinal = String(document.case.ordinal + 1).padStart(3, "0");
  const identity = createHash("sha256")
    .update(document.case.id)
    .digest("hex")
    .slice(0, 12);
  return `screenshots/${document.theme}/case-${ordinal}-${identity}`;
}

/** All retained PNGs must belong to one case and match its recorded bytes. */
export function validateCaseScreenshotArtifacts({
  caseDocuments,
  fileBytes,
  pathPrefix = "",
  requireScreenshots = false,
}) {
  const claimed = new Set();
  const manifest = [];
  for (const document of caseDocuments) {
    const screenshots = document.screenshots ?? [];
    if (!Array.isArray(screenshots))
      throw new Error("WEB_BROWSER_SCREENSHOT_MANIFEST_INVALID");
    const directory = caseScreenshotDirectory(document);
    for (const screenshot of screenshots) {
      const name =
        typeof screenshot?.path === "string"
          ? screenshot.path.slice(directory.length + 1)
          : "";
      if (
        !screenshot?.path?.startsWith(`${directory}/`) ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/u.test(name) ||
        !/^[a-f0-9]{64}$/u.test(screenshot.sha256 ?? "") ||
        !Number.isSafeInteger(screenshot.bytes) ||
        screenshot.bytes < PNG_SIGNATURE.length
      )
        throw new Error("WEB_BROWSER_SCREENSHOT_REFERENCE_INVALID");
      const path = `${pathPrefix}${screenshot.path}`;
      if (claimed.has(path))
        throw new Error("WEB_BROWSER_SCREENSHOT_DUPLICATE");
      const bytes = fileBytes.get(path);
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.subarray(0, 8).equals(PNG_SIGNATURE) ||
        bytes.length !== screenshot.bytes ||
        createHash("sha256").update(bytes).digest("hex") !== screenshot.sha256
      )
        throw new Error(`WEB_BROWSER_SCREENSHOT_BYTES_MISMATCH:${path}`);
      claimed.add(path);
      manifest.push({
        ...screenshot,
        caseId: document.case.id,
        theme: document.theme,
      });
    }
    // Version-1 historical JSON without a screenshots field keeps its original
    // meaning. It is never represented as retained PNG evidence.
    const verifyRequired =
      requireScreenshots && Object.hasOwn(document, "screenshots");
    const visual = document.result?.visual;
    if (
      verifyRequired &&
      visual?.screenshotBytes > 0 &&
      !screenshots.some(
        (entry) =>
          entry.path === visual.screenshotPath &&
          entry.sha256 === visual.screenshotSha256 &&
          entry.bytes === visual.screenshotBytes,
      )
    )
      throw new Error("WEB_BROWSER_SCREENSHOT_PRIMARY_MISSING");
    const secondary = [
      visual?.interactionScreenshot,
      ...Object.values(visual?.intermediateScreenshots ?? {}),
    ];
    for (const image of secondary) {
      if (
        image?.bytes > 0 &&
        verifyRequired &&
        !screenshots.some(
          (entry) =>
            entry.path === image.path &&
            entry.sha256 === image.sha256 &&
            entry.bytes === image.bytes,
        )
      )
        throw new Error("WEB_BROWSER_SCREENSHOT_INTERACTION_MISSING");
    }
  }
  for (const path of fileBytes.keys()) {
    if (path.endsWith(".png") && !claimed.has(path))
      throw new Error(`WEB_BROWSER_SCREENSHOT_UNREFERENCED:${path}`);
  }
  return manifest;
}
