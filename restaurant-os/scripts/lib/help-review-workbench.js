/* Offline review aid. It never writes approval into the product catalog. */
const catalog = JSON.parse(document.getElementById("catalog").textContent);
let active = catalog.pages[0];
const drafts = new Map();
const content = document.getElementById("content");
const form = document.getElementById("review");
const status = document.getElementById("status");
document.getElementById("binding").textContent =
  `Checkout ${catalog.head.slice(0, 12)} · catálogo ${catalog.catalogRelease.slice(0, 12)} · ${catalog.pages.length} páginas`;
function node(tag, text, parent, attributes = {}) {
  const element = document.createElement(tag);
  element.textContent = text;
  for (const [key, value] of Object.entries(attributes))
    element.setAttribute(key, value);
  parent.append(element);
  return element;
}
function saveDraft() {
  drafts.set(active.pageId, {
    fields: Object.fromEntries(new FormData(form)),
    steps: [...content.querySelectorAll("input[type=checkbox]")].map(
      (input) => input.checked,
    ),
  });
}
function render(page) {
  active = page;
  content.replaceChildren();
  form.reset();
  status.textContent = "";
  node("h2", page.title["pt-BR"], content, { tabindex: "-1" });
  node(
    "p",
    `${page.pageId} · ${page.contentStatus} · responsável declarado: ${page.owner || "sem responsável"}`,
    content,
  );
  node(
    "p",
    `Rotas: ${page.routePatterns.join(", ")}. Permissões (${page.permissionMode}): ${page.requiredPermissions.join(", ") || "nenhuma adicional"}. Flags: ${page.requiredFlags.join(", ") || "nenhuma"}.`,
    content,
  );
  if (!page.procedures.length)
    node(
      "p",
      "Ainda não há procedimento. Registre a lacuna; uma página estrutural não pode receber aprovação de passos inexistentes.",
      content,
      { class: "notice" },
    );
  for (const procedure of page.procedures) {
    const section = node("section", "", content, { class: "procedure" });
    node("h3", procedure.title["pt-BR"], section);
    node("p", procedure.whenToUse["pt-BR"], section);
    node(
      "p",
      `Permissões (${procedure.permissionMode}): ${procedure.requiredPermissions.join(", ") || "nenhuma adicional"}`,
      section,
    );
    for (const pre of procedure.preconditions)
      node("p", `Antes: ${pre["pt-BR"]}`, section);
    const list = node("ol", "", section);
    procedure.steps.forEach((step, index) => {
      const row = node("li", "", list);
      node("strong", step.action["pt-BR"], row);
      node("p", `Esperado: ${step.expect["pt-BR"]}`, row);
      const label = node("label", "Executado com a permissão indicada ", row);
      const check = node("input", "", label, {
        type: "checkbox",
        "data-step": `${procedure.procedureId}:${index + 1}`,
      });
      check.addEventListener("change", () => saveDraft());
    });
    node("p", `Resultado: ${procedure.outcome["pt-BR"]}`, section);
    for (const problem of procedure.troubleshooting)
      node(
        "p",
        `${problem.symptom["pt-BR"]} → ${problem.resolution["pt-BR"]}`,
        section,
      );
  }
  const draft = drafts.get(page.pageId);
  if (draft) {
    for (const [key, value] of Object.entries(draft.fields))
      form.elements.namedItem(key).value = value;
    [...content.querySelectorAll("input[type=checkbox]")].forEach(
      (input, index) => {
        input.checked = draft.steps[index] ?? false;
      },
    );
  }
  for (const button of document.querySelectorAll("#pages button"))
    button.setAttribute(
      "aria-current",
      String(button.dataset.page === page.pageId),
    );
}
function renderNavigation() {
  const nav = document.getElementById("pages");
  nav.replaceChildren();
  const query = document
    .getElementById("search")
    .value.normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  for (const page of catalog.pages) {
    if (
      !`${page.pageId} ${page.title["pt-BR"]}`
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .includes(query)
    )
      continue;
    const button = node("button", page.title["pt-BR"], nav, {
      type: "button",
      "data-page": page.pageId,
      "aria-current": String(page.pageId === active.pageId),
    });
    button.addEventListener("click", () => {
      saveDraft();
      render(page);
      content.querySelector("h2").focus();
    });
  }
}
document.getElementById("search").addEventListener("input", renderNavigation);
form.addEventListener("input", saveDraft);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const fields = Object.fromEntries(new FormData(form));
  const steps = [...content.querySelectorAll("input[type=checkbox]")].map(
    (input) => ({ step: input.dataset.step, executed: input.checked }),
  );
  if (
    fields.result === "passed" &&
    (!steps.length || steps.some((step) => !step.executed))
  ) {
    status.textContent =
      "Para declarar execução, confira todos os passos; se faltou acesso ou procedimento, use o resultado bloqueado.";
    return;
  }
  const receipt = {
    schemaVersion: 1,
    kind: "help_review_attempt",
    approval: "PENDING_DOMAIN_REVIEW",
    recordedAt: new Date().toISOString(),
    head: catalog.head,
    catalogRelease: catalog.catalogRelease,
    catalogHash: catalog.catalogHash,
    pageId: active.pageId,
    sourceHash: active.sourceHash,
    ...fields,
    steps,
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(receipt, null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  const link = node("a", "", document.body, {
    href: url,
    download: `help-review-${active.pageId}-${Date.now()}.json`,
  });
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status.textContent =
    "Recibo baixado. Revisão de domínio e gate do catálogo continuam necessários; nenhuma página foi publicada.";
});
renderNavigation();
render(active);
