import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { React, act, click, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * A PORTA DO CARDAPIO NOVO (onda 1): a tela de antes e o padrao; a faixa
 * "Experimentar" grava "novo" neste aparelho (e recarregar mantem); "Voltar"
 * grava "antigo"; o painel troca uma tela pela outra com as MESMAS props.
 */

const t = (key) => key;
const stubs = { "react-i18next": { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) } };
const KEY = "mawall.cardapio.experience";
// Um modulo de preferencia so, como no app (cada loadComponent tem cache proprio).
const preference = loadComponent("features/cardapio/cardapio-preference.ts");
const { CardapioDoor } = loadComponent("features/cardapio/CardapioDoor.tsx", { ...stubs, "./cardapio-preference": preference });
const { useCardapioExperience } = loadComponent("features/cardapio/use-cardapio-experience.ts", {
  "./cardapio-preference": preference,
});

function Probe() {
  return React.createElement("output", null, useCardapioExperience());
}

test("sem escolha gravada, o aparelho abre o Cardapio de antes", () => {
  window.localStorage.removeItem(KEY);
  assert.equal(preference.readCardapioExperience(), "antigo");
  window.localStorage.setItem(KEY, "qualquer");
  assert.equal(preference.readCardapioExperience(), "antigo");
  window.localStorage.removeItem(KEY);
});

test("a faixa grava 'novo', quem le a preferencia troca na hora, e recarregar mantem", async () => {
  window.localStorage.removeItem(KEY);
  const probe = await mount(Probe);
  assert.equal(probe.element.textContent, "antigo");
  const door = await mount(CardapioDoor);
  const button = door.element.querySelector("button");
  assert.equal(button.textContent, "menu.door.try");
  assert.equal(door.element.querySelector("aside").getAttribute("aria-label"), "menu.door.label");
  await click(button);
  assert.equal(window.localStorage.getItem(KEY), "novo");
  assert.equal(probe.element.textContent, "novo");
  // "Recarregar": a leitura vem do armazenamento, nao da memoria do modulo.
  assert.equal(preference.readCardapioExperience(), "novo");
  await act(async () => preference.setCardapioExperience("antigo"));
  assert.equal(window.localStorage.getItem(KEY), "antigo");
  assert.equal(probe.element.textContent, "antigo");
  await door.unmount();
  await probe.unmount();
});

test("a faixa pergunta ao rascunho aberto antes de trocar de tela", async () => {
  window.localStorage.removeItem(KEY);
  // Um editor com rascunho cancela o pedido de navegacao do painel.
  const veto = (event) => event.preventDefault();
  window.addEventListener("restaurant-os:workspace-navigation-request", veto);
  const door = await mount(CardapioDoor);
  await click(door.element.querySelector("button"));
  assert.equal(window.localStorage.getItem(KEY), null, "trocou de tela por cima do rascunho");
  window.removeEventListener("restaurant-os:workspace-navigation-request", veto);
  await door.unmount();
});

test("o painel: antigo = faixa + tela de antes; novo = tela nova com as mesmas props", () => {
  const dashboard = readFileSync(new URL("../pages/OperationalDashboard.tsx", import.meta.url), "utf8");
  const start = dashboard.indexOf('case "menu": {');
  const end = dashboard.indexOf('case "inventory":', start);
  assert.ok(start > 0 && end > start, "o case do Cardapio existe");
  const menuCase = dashboard.slice(start, end);
  assert.match(menuCase, /const menuCenter = \(\s*<MenuCenter/);
  assert.match(menuCase, /if \(cardapioExperience === "novo"\)\s*return <CardapioNovo \{\.\.\.menuCenter\.props\} \/>;/);
  assert.match(menuCase, /<CardapioDoor \/>\s*\{menuCenter\}/);
  assert.match(dashboard, /const cardapioExperience = useCardapioExperience\(\);/);
  // A tela de antes continua com a definicao preguicosa intocada.
  assert.match(
    dashboard,
    /const MenuCenter = retryableLazyComponent\(\s*withLocalePart\(\["menu", "inventory"\], \(\) =>\s*loadSectionModule<typeof MenuCenterModule>\("menu"\)/,
  );
});
