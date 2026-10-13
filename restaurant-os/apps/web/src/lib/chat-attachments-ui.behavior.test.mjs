import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { useChatAttachments } = loadComponent(
  "components/brain/use-chat-attachments.ts",
  {
    "../../lib/chat-attachments": {
      attachmentError: (files, count = 0) =>
        files.length + count > 3 ? "tooMany" : null,
      prepareChatAttachment: async (file) => file,
    },
  },
);
let latest;
function Composer({ enabled = true }) {
  latest = useChatAttachments({ enabled });
  return React.createElement(
    "div",
    {
      onPaste: latest.onPaste,
      onDrop: latest.onDrop,
      onDragOver: latest.onDragOver,
    },
    latest.attachments.length,
  );
}
const image = () => new File(["image"], "private.png", { type: "image/png" });

test("disabled attachment controls never accept pasted or dropped files", async () => {
  const view = await mount(Composer, { enabled: false });
  try {
    await act(async () => latest.addFiles([image()]));
    assert.equal(latest.attachments.length, 0);
  } finally {
    await view.unmount();
  }
});
test("removing a preview and disabling the feature revoke local blob URLs", async () => {
  const previousRevoke = URL.revokeObjectURL;
  const revoked = [];
  URL.revokeObjectURL = (url) => revoked.push(url);
  const view = await mount(Composer);
  try {
    await act(async () => latest.addFiles([image(), image()]));
    const urls = latest.attachments.map((item) => item.previewUrl);
    await act(async () => latest.removeAttachment(latest.attachments[0].id));
    assert.equal(latest.attachments.length, 1);
    assert.deepEqual(revoked, [urls[0]]);
    await view.render({ enabled: false });
    assert.equal(latest.attachments.length, 0);
    assert.deepEqual(revoked, urls);
  } finally {
    await view.unmount();
    URL.revokeObjectURL = previousRevoke;
  }
});
test("paste and drop use the same bounded pending list", async () => {
  const view = await mount(Composer);
  try {
    const target = view.element.firstChild;
    const paste = new window.Event("paste", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(paste, "clipboardData", {
      value: { files: [image()] },
    });
    await act(async () => target.dispatchEvent(paste));
    assert.equal(latest.attachments.length, 1);
    assert.equal(paste.defaultPrevented, true);
    const drop = new window.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", {
      value: { files: [image(), image(), image()] },
    });
    await act(async () => target.dispatchEvent(drop));
    assert.equal(latest.attachments.length, 1);
    assert.equal(latest.error, "tooMany");
  } finally {
    await view.unmount();
  }
});
test("the source chip opens the extracted table and Escape restores focus", async () => {
  const calls = [];
  const { ChatAttachmentSource } = loadComponent(
    "components/brain/ChatAttachments.tsx",
    {
      "react-i18next": {
        useTranslation: () => ({
          t: (key) => key,
          i18n: { language: "pt-BR" },
        }),
      },
      "../../lib/api": {
        api: {
          request: async (path, options) => {
            calls.push({ path, options });
            return {
              ref: "doc:1",
              tipo: "Nota fiscal",
              legivel: true,
              fornecedor: "Fornecedor",
              data: "",
              itens: [
                {
                  descricao: "Farinha",
                  quantidade: 2,
                  unidade: "kg",
                  precoUnitarioCents: 500,
                  totalCents: 1000,
                  pagina: 1,
                  trecho: "Farinha 2 kg",
                },
              ],
              totalCents: 1000,
              naoLidos: [],
              observacoes: [],
            };
          },
        },
      },
    },
  );
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  const view = await mount(ChatAttachmentSource, {
    token: "test-token",
    conversationId: "conversation-1",
    source: { ref: "doc:1", label: "Anexo 1" },
  });
  try {
    const trigger = view.element.querySelector("button");
    await click(trigger);
    assert.equal(
      calls[0].path,
      "/assistant/chat/conversations/conversation-1/attachments/doc%3A1",
    );
    assert.equal(view.element.querySelectorAll("tbody tr").length, 1);
    assert.match(view.element.querySelector("table").textContent, /Farinha/);
    assert.match(view.element.querySelector("table").textContent, /10,00/);
    await act(async () =>
      view.element
        .querySelector("dialog")
        .dispatchEvent(
          new window.Event("cancel", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(view.element.querySelector("dialog"), null);
    assert.equal(document.activeElement, trigger);
  } finally {
    await view.unmount();
  }
});
