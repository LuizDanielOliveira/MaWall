import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Script } from "node:vm";
const { JSDOM } = createRequire(
  new URL("../../apps/web/package.json", import.meta.url),
)("jsdom");
const script = readFileSync(
  new URL("../lib/help-review-workbench.js", import.meta.url),
  "utf8",
);
test("review aid renders source as text and cannot approve missing or unchecked procedures", () => {
  const page = {
    pageId: "cash",
    title: { "pt-BR": "<img onerror=alert(1)>" },
    contentStatus: "STRUCTURAL_ONLY",
    owner: "operations",
    routePatterns: ["/app/cash"],
    requiredPermissions: [],
    permissionMode: "all",
    requiredFlags: [],
    sourceHash: "hash",
    procedures: [],
  };
  const catalog = {
    head: "abc",
    catalogRelease: "def",
    catalogHash: "hash",
    pages: [page],
  };
  const dom = new JSDOM(
    `<input id="search"><nav id="pages"></nav><small id="binding"></small><div id="content"></div><form id="review"><input name="reviewer"><input name="role"><input name="environment"><input name="evidence"><select name="result"><option value="passed">Passed</option><option value="blocked">Blocked</option></select><textarea name="notes"></textarea></form><p id="status"></p><script type="application/json" id="catalog">${JSON.stringify(catalog).replaceAll("<", "\\u003c")}</script>`,
    { runScripts: "outside-only" },
  );
  try {
    new Script(script).runInContext(dom.getInternalVMContext());
    const doc = dom.window.document;
    assert.equal(doc.querySelector("#content img"), null);
    assert.equal(doc.querySelector("h2").textContent, "<img onerror=alert(1)>");
    let downloads = 0;
    dom.window.URL.createObjectURL = () => {
      downloads++;
      return "blob:test";
    };
    dom.window.URL.revokeObjectURL = () => {};
    doc
      .getElementById("review")
      .dispatchEvent(new dom.window.Event("submit", { cancelable: true }));
    assert.equal(downloads, 0);
    assert.match(doc.getElementById("status").textContent, /bloqueado/);
    doc.getElementById("search").value = "nao existe";
    doc.getElementById("search").dispatchEvent(new dom.window.Event("input"));
    assert.equal(doc.querySelectorAll("#pages button").length, 0);
  } finally {
    dom.window.close();
  }
});
