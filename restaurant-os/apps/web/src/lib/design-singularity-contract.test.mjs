import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test from "node:test";

const read = (p) => readFile(new URL(p, import.meta.url), "utf8");

const srcRoot = fileURLToPath(new URL("..", import.meta.url));

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, out);
    } else if (/\.(tsx?|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = await walk(srcRoot);
const sources = await Promise.all(
  files.map(async (file) => ({
    file: path.relative(srcRoot, file).replaceAll("\\", "/"),
    text: await readFile(file, "utf8"),
  })),
);
const packageJson = await read("../../package.json");
const toast = await read("../ui/components/Toast.tsx");
const providers = await read("../app/providers.tsx");

test("lucide-react is the only icon library", () => {
  assert.match(
    packageJson,
    /"lucide-react":/,
    "lucide-react must stay declared as the icon library",
  );
  const forbiddenPackages = [
    "@phosphor-icons",
    "react-icons",
    "@heroicons",
    "@tabler/icons",
    "feather-icons",
    "ionicons",
  ];
  for (const pkg of forbiddenPackages) {
    assert.ok(
      !packageJson.includes(`"${pkg}`),
      `${pkg} must not be declared in apps/web/package.json — lucide-react is the single icon library`,
    );
    const offenders = sources.filter(({ text }) =>
      new RegExp(`from ["']${pkg}`).test(text),
    );
    assert.deepEqual(
      offenders.map(({ file }) => file),
      [],
      `no source may import icons from ${pkg}`,
    );
  }
});

test("toast has a single global provider rendered through the v2 portal", () => {
  const providerDefinitions = sources.filter(
    ({ file, text }) =>
      /(?:export )?(?:function|const) ToastProvider\b/.test(text) &&
      file !== "ui/components/Toast.tsx",
  );
  assert.deepEqual(
    providerDefinitions.map(({ file }) => file),
    [],
    "ToastProvider may only be defined in ui/components/Toast.tsx",
  );
  assert.match(
    toast,
    /createPortal\(/,
    "the toast viewport must render through createPortal",
  );
  assert.match(
    toast,
    /data-ui-version="2"/,
    "the toast portal must carry data-ui-version=\"2\" (V2 tokens are scoped to that attribute)",
  );
  assert.match(
    toast,
    /data-ui-scope="portal"/,
    "the toast portal must carry data-ui-scope=\"portal\" so root painting rules skip it",
  );
  const providerMounts = providers.match(/<ToastProvider>/g) ?? [];
  assert.equal(
    providerMounts.length,
    1,
    "providers.tsx must mount exactly one global ToastProvider",
  );
  const forbiddenToastLibs = [
    "react-hot-toast",
    "react-toastify",
    "sonner",
    "notistack",
  ];
  for (const pkg of forbiddenToastLibs) {
    assert.ok(
      !packageJson.includes(`"${pkg}"`),
      `${pkg} must not be declared — the ds toast is the single notification surface`,
    );
  }
  const legacyToast = sources.filter(({ text }) =>
    text.includes("salon-toast"),
  );
  assert.deepEqual(
    legacyToast.map(({ file }) => file),
    [],
    "the legacy salon-toast surface must stay deleted",
  );
});

test("skeleton has a single ds implementation", () => {
  const componentDefinitions = sources.filter(
    ({ file, text }) =>
      /(?:export )?function Skeleton\b|const Skeleton =/.test(text) &&
      file !== "ui/components/Skeleton.tsx",
  );
  assert.deepEqual(
    componentDefinitions.map(({ file }) => file),
    [],
    "the Skeleton component may only be defined in ui/components/Skeleton.tsx",
  );
  const cssDefinitions = sources.filter(
    ({ file, text }) =>
      file.endsWith(".css") &&
      /\.ds-skeleton[^-\w]/.test(text) &&
      !/^ui\/components\.css$/.test(file),
  );
  assert.deepEqual(
    cssDefinitions.map(({ file }) => file),
    [],
    "ds-skeleton styling belongs to ui/components.css only",
  );
  const skeletonCss = sources.find(({ file }) => file === "ui/components.css");
  assert.ok(skeletonCss, "ui/components.css must exist");
  assert.match(
    skeletonCss.text,
    /\.ds-skeleton\s*\{/,
    "ui/components.css must style .ds-skeleton",
  );
});
