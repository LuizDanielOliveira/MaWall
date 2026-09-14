/**
 * React's client useId counter is unique within a document, not stable across
 * fresh mounts. Preserve raw evidence and every native DOM id; compare only
 * this complete, known KDS tab/panel relationship by its semantic identity.
 */
export function kdsVisualAnchorIdentities(anchors, pathname) {
  const identities = new Map();
  if (!["/app/kitchen", "/app/bar"].includes(pathname)) return identities;
  if (!Array.isArray(anchors)) return identities;
  const panels = anchors.filter(
    (anchor) =>
      anchor?.tag === "div" &&
      anchor.classes?.length === 1 &&
      anchor.classes[0] === "kds-workspace-panel" &&
      /^_r_[0-9a-v]+_$/.test(anchor.id),
  );
  if (panels.length !== 1) return identities;
  const panel = panels[0];
  const views = ["focus", "flow", "stations", "grid", "pass"];
  const tabs = views.map((view) => {
    const matches = anchors.filter(
      (anchor) => anchor?.id === `${panel.id}-${view}`,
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
    return identities;
  // A partial group, duplicate, extra suffix or mixed namespace is not a
  // recognized relationship and must keep ordinary strict id comparison.
  const members = new Set([panel, ...tabs]);
  if (
    anchors.some(
      (anchor) =>
        anchor?.id?.startsWith(`${panel.id}-`) && !members.has(anchor),
    )
  )
    return identities;
  identities.set(panel, "kds-workspace-panel");
  tabs.forEach((tab, index) =>
    identities.set(tab, `kds-workspace-tab-${views[index]}`),
  );
  return identities;
}

/** Self-contained because CDP evaluates this function in the page context. */
export function browserKdsTabIdentityAudit() {
  const failures = [];
  const views = ["focus", "flow", "stations", "grid", "pass"];
  const documentIds = new Map();
  for (const element of document.querySelectorAll("[id]")) {
    const matches = documentIds.get(element.id) ?? [];
    matches.push(element);
    documentIds.set(element.id, matches);
  }
  const unique = (element) =>
    Boolean(element?.id) && documentIds.get(element.id)?.length === 1;
  for (const board of document.querySelectorAll(".kds-board")) {
    const owned = (selector) =>
      [...board.querySelectorAll(selector)].filter(
        (element) => element.closest(".kds-board") === board,
      );
    const switches = owned(".kds-view-switch");
    // Ticket details reuse the kds-board styling but have no view switch.
    const panels = owned(".kds-workspace-panel");
    if (!switches.length && !panels.length) continue;
    const fail = (message) => failures.push(`KDS tab identity: ${message}`);
    if (switches.length !== 1 || panels.length !== 1) {
      fail("expected one view switch and one workspace panel per board");
      continue;
    }
    const tablist = switches[0],
      panel = panels[0];
    if (tablist.getAttribute("role") !== "tablist")
      fail("view switch must have tablist role");
    if (panel.getAttribute("role") !== "tabpanel" || !unique(panel))
      fail("workspace panel must have tabpanel role and a unique nonempty id");
    const tabs = [...tablist.children];
    if (tabs.length !== views.length) {
      fail("expected exactly five view tabs");
      continue;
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
      fail("workspace panel must be labelled by its single selected tab");
    tabs.forEach((tab, index) => {
      if (
        tab.tagName !== "BUTTON" ||
        tab.getAttribute("role") !== "tab" ||
        !unique(tab) ||
        tab.id !== `${panel.id}-${views[index]}`
      )
        fail(`${views[index]} must have tab role and a unique matching id`);
      if (
        tab.getAttribute("aria-controls") !== panel.id ||
        document.getElementById(tab.getAttribute("aria-controls")) !== panel
      )
        fail(`${views[index]} must control its own workspace panel`);
      const active = tab === selected[0];
      if (
        tab.getAttribute("aria-selected") !== String(active) ||
        tab.tabIndex !== (active ? 0 : -1)
      )
        fail(`${views[index]} selection and tab stop disagree`);
    });
  }
  return { failures };
}
