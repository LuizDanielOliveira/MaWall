import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O QUE SOBROU DO CONTRATO DO CHAT DA SINAPSE (auditoria de testes, item 12,
 * fase 2, continuacao). O retrato de `includes()` (dialogo modal, Escape,
 * Tab, rotulo do campo, `aria-live`, parar/repetir/copiar/util nos dois
 * idiomas) e o cliente (`clientRequestId`, `conversationId`,
 * `cancelAssistantChat`) viraram `brain-chat-ux.behavior`, com o `BrainChat`
 * e o `api.ts` reais. Ficam o `import()` do chat no `BrainCenter` (divisao
 * de chunk, que o jsdom nao mede) e as quebras da folha (container queries,
 * que o jsdom nao aplica).
 */
const center = readFileSync(
  new URL("../components/brain/BrainCenter.tsx", import.meta.url),
  "utf8",
);
// As quebras da conversa moram na folha DO CHAT (brain-chat.css, importada
// pelo proprio BrainChat) desde 02/09/2026. Antes viviam em shift-command.css,
// a folha do painel — e o chat, que e chunk lazy, dependia de um estilo que
// outro componente trazia.
const css = readFileSync(
  new URL("../components/brain/brain-chat.css", import.meta.url),
  "utf8",
);

test("AI chat is a lazy chunk of the Sinapse center", () => {
  assert.match(center, /retryableLazyComponent\(\(\) =>/);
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
