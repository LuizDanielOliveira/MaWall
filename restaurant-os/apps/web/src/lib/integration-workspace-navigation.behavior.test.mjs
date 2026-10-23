import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const {
  IntegrationWorkspaceGuide,
  IntegrationLegacyNav,
  IntegrationAreaHeading,
} = loadComponent("components/integrations/IntegrationWorkspaceGuide.tsx", {
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
});

test("legacy area navigation moves keyboard focus without remounting an edited form", async () => {
  let mounts = 0;
  function Draft() {
    const [value, setValue] = React.useState("");
    React.useEffect(() => {
      mounts += 1;
    }, []);
    return React.createElement("textarea", {
      "aria-label": "Reply draft",
      value,
      onChange: (event) => setValue(event.target.value),
    });
  }
  const view = await mount(() =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(IntegrationWorkspaceGuide, {
        tabs: ["overview", "store", "catalog", "reviews", "settings"],
      }),
      React.createElement(IntegrationLegacyNav, {
        tabs: ["overview", "store", "catalog", "reviews", "settings"],
      }),
      React.createElement(IntegrationAreaHeading, { tab: "catalog" }),
      React.createElement(Draft),
      React.createElement(IntegrationAreaHeading, { tab: "reviews" }),
    ),
  );
  try {
    const field = view.element.querySelector("textarea");
    await input(field, "A reply that is still being written");
    const catalog = view.element.querySelector("#integration-area-catalog");
    const reviews = view.element.querySelector("#integration-area-reviews");
    const scrolled = [];
    catalog.scrollIntoView = (options) => scrolled.push(["catalog", options]);
    reviews.scrollIntoView = (options) => scrolled.push(["reviews", options]);
    await click(
      view.element.querySelector(
        '.integration-task-grid a[href="#integration-area-catalog"]',
      ),
    );
    assert.equal(document.activeElement, catalog);
    await click(
      view.element.querySelector(
        '.integration-area-nav a[href="#integration-area-reviews"]',
      ),
    );
    assert.equal(document.activeElement, reviews);
    assert.equal(view.element.querySelector("textarea"), field);
    assert.equal(field.value, "A reply that is still being written");
    assert.equal(mounts, 1);
    assert.deepEqual(scrolled, [
      ["catalog", { block: "start", behavior: "auto" }],
      ["reviews", { block: "start", behavior: "auto" }],
    ]);
  } finally {
    await view.unmount();
  }
});

test("workspace only offers declared management areas and leaves modified route clicks native", async () => {
  const selected = [];
  const view = await mount(IntegrationWorkspaceGuide, {
    tabs: ["overview", "catalog", "settings"],
    onSelect: (tab) => selected.push(tab),
    hrefFor: (tab) => `/app/integrations/store-1/${tab}`,
  });
  try {
    const links = view.element.querySelectorAll("a");
    assert.equal(links.length, 1);
    assert.equal(
      links[0].getAttribute("href"),
      "/app/integrations/store-1/catalog",
    );
    const modified = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    let preventedByWorkspace = null;
    document.body.addEventListener(
      "click",
      (event) => {
        preventedByWorkspace = event.defaultPrevented;
        // JSDOM cannot open tabs. Observe the real handler before stopping the
        // browser default at the outer test boundary, after React's root.
        event.preventDefault();
      },
      { once: true },
    );
    links[0].dispatchEvent(modified);
    assert.equal(preventedByWorkspace, false);
    assert.deepEqual(selected, []);
    await click(links[0]);
    assert.deepEqual(selected, ["catalog"]);
  } finally {
    await view.unmount();
  }
});
