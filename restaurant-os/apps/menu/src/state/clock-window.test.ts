import assert from "node:assert/strict";
import { test } from "node:test";
import { clockWindow } from "./clock-window.ts";

const at = (hour: number, minute: number) => new Date(2026, 10, 20, hour, minute, 0, 0).getTime();

test("o prazo vira hora de relogio, cada ponta arredondada para cima em 5 minutos", () => {
  assert.equal(clockWindow(70, 90, at(20, 2)), "21:15–21:35");
  assert.equal(clockWindow(60, 80, at(20, 0)), "21:00–21:20");
});

test("atravessa a meia-noite sem inventar hora", () => {
  assert.equal(clockWindow(30, 50, at(23, 41)), "00:15–00:35");
});

test("nunca promete antes do prazo minimo", () => {
  // 20:01 + 20 min = 20:21; arredondar para baixo daria 20:20, um minuto cedo demais.
  assert.equal(clockWindow(20, 40, at(20, 1)), "20:25–20:45");
});
