/**
 * Client useId counters are opaque across mounts. Recognize only the two
 * complete Menu tab relationships; retain native IDs and raw captured evidence.
 */
export function menuVisualAnchorIdentities(anchors, pathname) {
  const identities = new Map();
  if (pathname !== "/app/menu" || !Array.isArray(anchors)) return identities;
  const panels = anchors.filter(
    (anchor) =>
      anchor?.tag === "div" &&
      anchor.classes?.length === 1 &&
      anchor.classes[0] === "mw-panel" &&
      /^_r_[0-9a-v]+_-panel$/.test(anchor.id),
  );
  if (panels.length !== 2) return identities;

  const groups = [
    { name: "workspace", views: ["products", "modifiers", "production"] },
    { name: "mode", views: ["catalog", "now", "showcase"] },
  ].map((group) => {
    const matches = panels.flatMap((panel) => {
      const prefix = panel.id.slice(0, -"-panel".length);
      const tabs = group.views.map((view) => {
        const matches = anchors.filter(
          (anchor) => anchor?.id === `${prefix}-tab-${view}`,
        );
        return matches.length === 1 ? matches[0] : null;
      });
      if (
        anchors.filter((anchor) => anchor?.id === panel.id).length !== 1 ||
        tabs.some(
          (tab) =>
            !tab ||
            tab.tag !== "button" ||
            !Array.isArray(tab.classes) ||
            (tab.classes.length !== 0 &&
              !(tab.classes.length === 1 && tab.classes[0] === "is-active")),
        ) ||
        tabs.filter((tab) => tab?.classes.includes("is-active")).length !== 1
      )
        return [];
      const members = new Set([panel, ...tabs]);
      if (
        anchors.some(
          (anchor) =>
            typeof anchor?.id === "string" &&
            (anchor.id === prefix || anchor.id.startsWith(`${prefix}-`)) &&
            !members.has(anchor),
        )
      )
        return [];
      return [{ ...group, panel, tabs, prefix }];
    });
    return matches.length === 1 ? matches[0] : null;
  });
  if (groups.some((group) => !group) || groups[0].prefix === groups[1].prefix)
    return identities;
  for (const { name, panel, tabs, views } of groups) {
    identities.set(panel, `menu-${name}-panel`);
    tabs.forEach((tab, index) =>
      identities.set(tab, `menu-${name}-tab-${views[index]}`),
    );
  }
  return identities;
}

/** Self-contained because CDP evaluates this function in the page context. */
export function browserMenuTabIdentityAudit(pathname) {
  const failures = [];
  if (pathname !== "/app/menu") return { failures };
  const fail = (message) => failures.push(`Menu tab identity: ${message}`);
  const documentIds = new Map();
  for (const element of document.querySelectorAll("[id]")) {
    documentIds.set(element.id, (documentIds.get(element.id) ?? 0) + 1);
  }
  const unique = (element) =>
    Boolean(element?.id) && documentIds.get(element.id) === 1;
  const roots = [...document.querySelectorAll(".mw")];
  if (roots.length !== 1) {
    fail("expected one Menu workspace");
    return { failures };
  }
  const root = roots[0];
  const childrenMatching = (element, selector) =>
    [...element.children].filter((child) => child.matches(selector));
  const workspaceLists = childrenMatching(root, ".mw-tabs");
  const workspacePanels = childrenMatching(root, ".mw-panel");
  if (workspaceLists.length !== 1 || workspacePanels.length !== 1) {
    fail("expected one workspace tablist and its own panel");
    return { failures };
  }
  const workspacePanel = workspacePanels[0];
  function auditGroup(list, panel, views, name) {
    if (list.getAttribute("role") !== "tablist")
      fail(`${name} list must have tablist role`);
    if (
      panel.getAttribute("role") !== "tabpanel" ||
      !unique(panel) ||
      !panel.id.endsWith("-panel") ||
      panel.tabIndex !== 0
    )
      fail(
        `${name} panel must have tabpanel role, a unique nonempty panel id and tabIndex 0`,
      );
    const prefix = panel.id.slice(0, -"-panel".length);
    const tabs = [...list.children];
    if (tabs.length !== views.length) {
      fail(`${name} must contain exactly three tabs`);
      return null;
    }
    const selected = tabs.filter(
      (tab) => tab.getAttribute("aria-selected") === "true",
    );
    if (
      selected.length !== 1 ||
      panel.getAttribute("aria-labelledby") !== selected[0]?.id ||
      document.getElementById(panel.getAttribute("aria-labelledby")) !==
        selected[0]
    )
      fail(`${name} panel must be labelled by its single selected tab`);
    tabs.forEach((tab, index) => {
      if (
        tab.tagName !== "BUTTON" ||
        tab.getAttribute("role") !== "tab" ||
        !unique(tab) ||
        tab.id !== `${prefix}-tab-${views[index]}`
      )
        fail(
          `${name} ${views[index]} must have tab role and a unique matching id`,
        );
      if (
        tab.getAttribute("aria-controls") !== panel.id ||
        document.getElementById(tab.getAttribute("aria-controls")) !== panel
      )
        fail(`${name} ${views[index]} must control its own panel`);
      const active = tab === selected[0];
      if (
        tab.getAttribute("aria-selected") !== String(active) ||
        tab.tabIndex !== (active ? 0 : -1) ||
        tab.classList.contains("is-active") !== active
      )
        fail(
          `${name} ${views[index]} selection, active class and tab stop disagree`,
        );
    });
    return selected.length === 1 ? views[tabs.indexOf(selected[0])] : null;
  }
  const activeWorkspace = auditGroup(
    workspaceLists[0],
    workspacePanel,
    ["products", "modifiers", "production"],
    "workspace",
  );
  const modeLists = [...root.querySelectorAll(".mw-health__modes")];
  const modePanels = childrenMatching(workspacePanel, ".mw-panel");
  // The inner relationship exists only while the products workspace is open.
  if (activeWorkspace !== "products") {
    if (modeLists.length || modePanels.length)
      fail("mode tabs and panel must belong to the products workspace");
    return { failures };
  }
  if (
    modeLists.length !== 1 ||
    modePanels.length !== 1 ||
    modeLists[0].closest(".mw-panel") !== workspacePanel
  ) {
    fail("expected one mode tablist and its own nested panel");
    return { failures };
  }
  auditGroup(
    modeLists[0],
    modePanels[0],
    ["catalog", "now", "showcase"],
    "mode",
  );
  return { failures };
}
