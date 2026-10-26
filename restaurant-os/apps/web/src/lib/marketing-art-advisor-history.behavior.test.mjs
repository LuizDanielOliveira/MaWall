import assert from "node:assert/strict";
import test from "node:test";
import { React, act, loadComponent, mount } from "./test-support/component-harness.mjs";

const { marketingArtAdvice } = loadComponent("components/marketing/marketing-art-advisor.ts");
const { MARKETING_ART_STYLES } = loadComponent("components/marketing/marketing-art-catalog.ts");
const { useMarketingArtHistory } = loadComponent("components/marketing/useMarketingArtHistory.ts");
const initial = () => ({ format: "story", style: "signature", palette: "signature", photoFocus: { x: 50, y: 50 }, textOnly: false, showQr: true });
const adviceInput = { objective: "product", hasPhoto: true, headline: "Burger da casa", conditions: "", format: "feed" };

async function historyFixture(value = initial()) {
  let history;
  function Probe() { history = useMarketingArtHistory(value); return React.createElement("output", null, JSON.stringify(history.value)); }
  const app = await mount(Probe);
  return { ...app, get history() { return history; }, async change(callback) { await act(async () => callback(history)); } };
}

test("visual undo and redo restore the complete chosen design while no-op choices add no step", async () => {
  const app = await historyFixture();
  try {
    await app.change(h => h.set({ palette: "signature" })); assert.equal(app.history.canUndo, false);
    await app.change(h => h.set({ style: "arch", palette: "berry", format: "portrait", showQr: false }));
    const chosen = JSON.parse(app.element.textContent);
    await app.change(h => h.undo()); assert.deepEqual(app.history.value, initial());
    assert.equal(app.history.canRedo, true);
    await app.change(h => h.redo()); assert.deepEqual(app.history.value, chosen);
    assert.equal(app.history.canRedo, false);
  } finally { await app.unmount(); }
});

test("one photo adjustment gesture undoes once and does not alias mutable caller coordinates", async () => {
  const app = await historyFixture();
  try {
    const focus = { x: 65, y: 50 };
    await app.change(h => h.set({ photoFocus: focus }, "photo-focus"));
    focus.x = 999;
    assert.equal(app.history.value.photoFocus.x, 65);
    await app.change(h => h.set({ photoFocus: { x: 78, y: 50 } }, "photo-focus"));
    await app.change(h => h.set({ photoFocus: { x: 78, y: 35 } }, "photo-focus"));
    await app.change(h => h.set({ palette: "citrus" }));
    await app.change(h => h.undo()); assert.deepEqual(app.history.value.photoFocus, { x: 78, y: 35 });
    await app.change(h => h.undo()); assert.deepEqual(app.history.value, initial());
    assert.equal(app.history.canUndo, false);
    await app.change(h => h.redo()); assert.deepEqual(app.history.value.photoFocus, { x: 78, y: 35 });
  } finally { await app.unmount(); }
});

test("a new visual edit after undo replaces the redo path", async () => {
  const app = await historyFixture();
  try {
    await app.change(h => h.set({ palette: "citrus" }));
    await app.change(h => h.set({ textOnly: true }));
    await app.change(h => h.undo());
    await app.change(h => h.set({ palette: "slate" }));
    assert.equal(app.history.canRedo, false);
    await app.change(h => h.redo());
    assert.equal(app.history.value.palette, "slate"); assert.equal(app.history.value.textOnly, false);
  } finally { await app.unmount(); }
});

test("resetting for a different campaign clears both history directions and previous photo choices", async () => {
  const app = await historyFixture();
  try {
    await app.change(h => h.set({ style: "arch", photoFocus: { x: 80, y: 20 }, textOnly: true }));
    await app.change(h => h.undo());
    const next = { ...initial(), format: "feed" };
    await app.change(h => h.reset(next));
    await app.change(h => { h.undo(); h.redo(); });
    assert.deepEqual(app.history.value, next);
    assert.equal(app.history.canUndo, false); assert.equal(app.history.canRedo, false);
  } finally { await app.unmount(); }
});

test("visual history is bounded and excludes unknown campaign or credential data", async () => {
  const app = await historyFixture({ ...initial(), campaign: { price: 2890 }, token: "synthetic", imageUrl: "https://example.com/private" });
  try {
    assert.deepEqual(Object.keys(app.history.value).sort(), Object.keys(initial()).sort());
    for (let x = 1; x <= 36; x++) await app.change(h => h.set({ photoFocus: { x, y: 50 } }));
    let count = 0;
    while (app.history.canUndo && count < 100) { await app.change(h => h.undo()); count++; }
    assert.equal(count, 30); assert.equal(app.history.value.photoFocus.x, 6);
    assert.equal(app.history.value.token, undefined);
  } finally { await app.unmount(); }
});

test("without a photo, recommendations prioritize compositions designed to work with words", () => {
  const advice = marketingArtAdvice({ ...adviceInput, hasPhoto: false });
  assert.deepEqual(advice.notes, ["no-photo"]);
  for (const suggestion of advice.suggestions) {
    assert.equal(MARKETING_ART_STYLES.find(style => style.id === suggestion.style).photo, "optional");
    assert.equal(suggestion.reason, "typography");
  }
});

test("long commercial conditions suggest more room without changing or hiding those conditions", () => {
  const input = Object.freeze({ ...adviceInput, format: "banner", conditions: "Condição comercial obrigatória. ".repeat(12) });
  const original = input.conditions;
  const advice = marketingArtAdvice(input);
  assert.equal(advice.recommendedFormat, "story"); assert.ok(advice.notes.includes("long-conditions"));
  assert.equal(input.conditions, original);
  assert.equal(marketingArtAdvice({ ...input, format: "story" }).recommendedFormat, null);
  assert.equal(marketingArtAdvice({ ...input, conditions: "Cupom CASA. Pedido mínimo R$ 50." }).recommendedFormat, null);
});

test("a long title avoids narrow title areas and makes the reason explicit", () => {
  const advice = marketingArtAdvice({ ...adviceInput, headline: "Pizza especial da casa com ingredientes escolhidos no seu cardápio de demonstração" });
  assert.ok(advice.notes.includes("long-title"));
  for (const suggestion of advice.suggestions) {
    const style = MARKETING_ART_STYLES.find(item => item.id === suggestion.style);
    assert.notEqual(style.titleSpace, "compact");
    if (suggestion.reason === "long-title") assert.equal(style.titleSpace, "generous");
  }
});

test("recommendations are deterministic, bounded, unique and justified across delivery objectives", () => {
  for (const objective of ["product", "promotion", "quiet_hours", "launch", "combo", "return"]) {
    for (const hasPhoto of [false, true]) for (const format of ["story", "feed", "portrait", "banner"]) {
      const input = { ...adviceInput, objective, hasPhoto, format };
      const advice = marketingArtAdvice(input, 6);
      assert.deepEqual(advice, marketingArtAdvice(input, 6));
      assert.equal(advice.suggestions.length, 6);
      assert.equal(new Set(advice.suggestions.map(item => item.style)).size, 6);
      for (const suggestion of advice.suggestions) {
        const style = MARKETING_ART_STYLES.find(item => item.id === suggestion.style);
        assert.ok(style);
        if (suggestion.reason === "objective") assert.ok(style.recommendedFor.includes(objective));
        if (suggestion.reason === "photo") { assert.equal(hasPhoto, true); assert.equal(style.photo, "preferred"); }
        if (suggestion.reason === "typography") { assert.equal(hasPhoto, false); assert.equal(style.photo, "optional"); }
      }
    }
  }
  assert.equal(marketingArtAdvice(adviceInput, 500).suggestions.length, 6);
  assert.equal(marketingArtAdvice(adviceInput, NaN).suggestions.length, 3);
});

test("the first three recommendations offer different creative directions, not three similar photos", () => {
  for (const objective of ["product", "promotion", "quiet_hours", "launch", "combo", "return"]) {
    for (const hasPhoto of [false, true]) for (const format of ["story", "feed", "portrait", "banner"]) {
      const advice = marketingArtAdvice({ ...adviceInput, objective, hasPhoto, format });
      const styles = advice.suggestions.map(s => MARKETING_ART_STYLES.find(style => style.id === s.style));
      assert.ok(new Set(styles.map(s => s.family)).size >= 2, `${objective}/${format}/${hasPhoto} needs contrasting families`);
      assert.ok(styles.some(s => ["price-signal", "seal", "checker", "type-stack"].includes(s.id)), "one direction makes the registered price easy to find");
      assert.ok(styles.some(s => !["price-signal", "seal", "checker", "type-stack"].includes(s.id) && s.family !== "photo-led" && (s.family === "editorial" || s.family === "typographic" || s.titleSpace === "generous")), "one direction gives the message room without becoming another photo-led layout");
      if (!hasPhoto) assert.ok(styles.every(s => s.photo === "optional"));
      if (["promotion", "quiet_hours"].includes(objective) && hasPhoto) assert.equal(advice.suggestions[0].reason, "price");
    }
  }
});

test("format affects curation and every new explanation matches the actual layout", () => {
  const series = ["story", "feed", "portrait", "banner"].map(format => marketingArtAdvice({ ...adviceInput, format }).suggestions);
  assert.ok(new Set(series.map(items => items.map(item => item.style).join(","))).size >= 3);
  for (const format of ["story", "feed", "portrait", "banner"]) {
    const advice = marketingArtAdvice({ ...adviceInput, format }, 6);
    for (const suggestion of advice.suggestions) {
      const style = MARKETING_ART_STYLES.find(item => item.id === suggestion.style);
      if (suggestion.reason === "price") assert.ok(["price-signal", "seal", "checker", "type-stack"].includes(style.id));
      if (suggestion.reason === "wide") {
        assert.equal(format, "banner");
        assert.ok(["panorama", "diptych", "postcard", "arch", "instant", "aperture", "steps"].includes(style.id));
      }
      if (suggestion.reason === "editorial") assert.equal(style.family, "editorial");
      if (suggestion.reason === "graphic") assert.equal(style.family, "graphic");
    }
  }
});
