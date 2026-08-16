import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const chat = readFileSync(
  new URL("../components/brain/BrainChat.tsx", import.meta.url),
  "utf8",
);
const center = readFileSync(
  new URL("../components/brain/BrainCenter.tsx", import.meta.url),
  "utf8",
);
// A folha do painel mudou de nome junto com a tela: `sinapse-command-center`
// (painel "IA operacional") virou `shift-command` (Comando do turno) em
// 16/08/2026. As quebras da conversa vieram junto — elas descrevem o chat, que
// nao mudou, e nao o painel, que foi refeito.
const css = readFileSync(
  new URL("../components/brain/shift-command.css", import.meta.url),
  "utf8",
);
const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
const ptBrBrain = readFileSync(
  new URL("../i18n/locales/parts/pt-BR.brain.ts", import.meta.url),
  "utf8",
);
const enUsBrain = readFileSync(
  new URL("../i18n/locales/parts/en-US.brain.ts", import.meta.url),
  "utf8",
);

test("AI chat accessibility snapshot keeps dialog, focus, stop, retry, copy and feedback", () => {
  const snapshot = {
    modal: chat.includes('aria-modal="true"'),
    escape: chat.includes('event.key === "Escape"'),
    focusTrap: chat.includes('event.key !== "Tab"'),
    labelledInput: chat.includes('htmlFor="sinapse-chat-question"'),
    liveRegion: chat.includes('aria-live="polite"'),
    stop:
      chat.includes('aria-label={t("brain.chat.stopAria")}') &&
      ptBrBrain.includes('stopAria: "Parar resposta"') &&
      enUsBrain.includes('stopAria: "Stop response"'),
    retry:
      chat.includes('t("brain.chat.retry")') &&
      ptBrBrain.includes('retry: "Tentar novamente"') &&
      enUsBrain.includes('retry: "Try again"'),
    copy:
      chat.includes('aria-label={t("brain.chat.copyResponse")}') &&
      ptBrBrain.includes('copyResponse: "Copiar resposta"') &&
      enUsBrain.includes('copyResponse: "Copy response"'),
    feedback:
      chat.includes('aria-label={t("brain.chat.feedbackUsefulAria")}') &&
      chat.includes('aria-label={t("brain.chat.feedbackNotUsefulAria")}') &&
      ptBrBrain.includes('feedbackUsefulAria: "Resposta útil"') &&
      enUsBrain.includes('feedbackUsefulAria: "Useful response"'),
  };

  assert.deepEqual(snapshot, {
    modal: true,
    escape: true,
    focusTrap: true,
    labelledInput: true,
    liveRegion: true,
    stop: true,
    retry: true,
    copy: true,
    feedback: true,
  });
});

test("AI chat is lazy and uses server conversations with cancellation", () => {
  assert.match(center, /retryableLazyComponent\(\(\) =>/);
  assert.match(api, /conversationId\?: string/);
  assert.match(api, /clientRequestId: string/);
  assert.match(api, /cancelAssistantChat/);
  assert.doesNotMatch(api, /body: \{ question: string; history\?/);
});

test("AI chat responsive snapshot has the required container breakpoints", () => {
  assert.match(css, /container-type:\s*inline-size/);
  for (const width of [400, 480, 768]) {
    assert.match(
      css,
      new RegExp(`@container sinapse-chat \\(max-width: ${width}px\\)`),
    );
  }
});
