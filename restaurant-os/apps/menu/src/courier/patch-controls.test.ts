import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { patch } from "./patch.ts";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom");

function scene(html: string) {
  const dom = new JSDOM(`<!doctype html><main>${html}</main><button id="outside">Fora</button>`);
  const doc = dom.window.document;
  const root = doc.querySelector("main")!;
  return {
    doc, root,
    update(next: string) {
      const fragment = doc.createRange().createContextualFragment(`<main>${next}</main>`);
      patch(root, fragment.firstElementChild!);
    },
    close: () => dom.window.close(),
  };
}

test("occurrence textarea keeps identity, caret and draft while focused, then adopts canonical clear", () => {
  const s = scene('<textarea data-key="note">inicial</textarea><p>aguardando</p>');
  try {
    const note = s.root.querySelector("textarea")!;
    note.focus(); note.value = "Cliente voltou"; note.setSelectionRange(3, 7);
    s.update('<textarea data-key="note">outra leitura</textarea><p>instrução nova</p>');
    assert.equal(s.doc.activeElement, note);
    assert.equal(note.value, "Cliente voltou");
    assert.equal(note.selectionStart, 3); assert.equal(note.selectionEnd, 7);
    assert.equal(s.root.querySelector("p")!.textContent, "instrução nova");
    s.doc.getElementById("outside")!.focus();
    s.update('<textarea data-key="note"></textarea><p>registrado</p>');
    assert.equal(s.root.querySelector("textarea"), note);
    assert.equal(note.value, "");
  } finally { s.close(); }
});

test("consent checkbox follows canonical state even after its live property was changed", () => {
  const s = scene('<input data-key="consent" type="checkbox"><p>desligado</p>');
  try {
    const input = s.root.querySelector("input")!;
    input.checked = true; input.checked = false; input.focus();
    s.update('<input data-key="consent" type="checkbox" checked><p>ligado</p>');
    assert.equal(s.root.querySelector("input"), input);
    assert.equal(input.checked, true);
    s.update('<input data-key="consent" type="checkbox"><p>revogado</p>');
    assert.equal(input.checked, false);
  } finally { s.close(); }
});

test("payment select preserves a focused choice and updates dirty live selection after blur", () => {
  const choices = (selected: string) => `<select data-key="method"><option value="cash" ${selected === "cash" ? "selected" : ""}>Dinheiro</option><option value="card" ${selected === "card" ? "selected" : ""}>Cartão</option></select>`;
  const s = scene(choices("cash"));
  try {
    const select = s.root.querySelector("select")!;
    select.focus(); select.value = "card";
    s.update(`${choices("cash")}<p>saldo atualizado</p>`);
    assert.equal(select.value, "card");
    assert.equal(s.doc.activeElement, select);
    s.doc.getElementById("outside")!.focus();
    s.update(choices("card"));
    s.update(choices("cash"));
    assert.equal(s.root.querySelector("select"), select);
    assert.equal(select.value, "cash");
  } finally { s.close(); }
});

test("a removed selected option cannot survive a new authorized set", () => {
  const s = scene('<select data-key="method"><option value="cash">Dinheiro</option><option value="card" selected>Cartão</option></select>');
  try {
    const select = s.root.querySelector("select")!; select.focus();
    s.update('<select data-key="method"><option value="cash" selected>Dinheiro</option></select>');
    assert.equal(select.value, "cash");
    assert.equal(s.doc.activeElement, select);
  } finally { s.close(); }
});
