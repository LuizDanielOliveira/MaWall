import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const [boardSource, cardSource, performanceStyles] = await Promise.all([
  readFile(
    new URL("../components/production/ProductionBoard.tsx", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL(
      "../components/production/ProductionTicketCard.tsx",
      import.meta.url,
    ),
    "utf8",
  ),
  readFile(
    new URL(
      "../components/production/production-performance.css",
      import.meta.url,
    ),
    "utf8",
  ),
]);

test("production board does not reconcile its full tree every second", () => {
  assert.doesNotMatch(
    boardSource,
    /setInterval\s*\(\s*\(\)\s*=>\s*setNow\s*\(/,
  );
  assert.match(
    boardSource,
    /window\.setInterval\(runTimedOperations,\s*1_000\)/,
  );
  assert.match(
    boardSource,
    /window\.setTimeout\(\(\)\s*=>\s*setNow\(Date\.now\(\)\),\s*delay\)/,
  );
  assert.match(boardSource, /const nextDeadline = activeTickets\.reduce/);
  assert.match(boardSource, /function LiveProductionTicketPanel/);
  assert.match(
    boardSource,
    /window\.setInterval\(\(\)\s*=>\s*setPanelNow\(Date\.now\(\)\),\s*1_000\)/,
  );
});

test("preparation deadlines only alert and never mark a ticket ready", () => {
  const timedOperationsStart = boardSource.indexOf(
    "const runTimedOperations = () =>",
  );
  const timedOperationsEnd = boardSource.indexOf(
    "const filteredTickets = useMemo",
    timedOperationsStart,
  );
  assert.notEqual(timedOperationsStart, -1);
  assert.notEqual(timedOperationsEnd, -1);

  const timedOperations = boardSource.slice(
    timedOperationsStart,
    timedOperationsEnd,
  );
  assert.match(timedOperations, /playAlertSound\(true\)/);
  assert.doesNotMatch(timedOperations, /markKitchenTicketReady/);
  assert.doesNotMatch(timedOperations, /markBarTicketReady/);
  assert.doesNotMatch(boardSource, /autoReadyRef/);

  // READY segue existindo apenas no handler disparado por acao explicita da UI.
  assert.match(
    boardSource,
    /if \(action === "ready"\) \{[\s\S]*?markKitchenTicketReady/,
  );
  assert.match(
    boardSource,
    /if \(action === "ready"\)\s*(?:\{\s*)?await api\.markBarTicketReady/,
  );
});

test("ticket clock is shared and rerenders only the temporal leaf", () => {
  assert.match(cardSource, /useSyncExternalStore\(/);
  assert.match(cardSource, /const productionClockListeners = new Set/);
  assert.match(cardSource, /function ProductionTicketTiming/);
  assert.match(cardSource, /export const ProductionTicketCard = memo\(/);
  assert.match(cardSource, /intencionalmente ignorado na memoizacao/);
  assert.doesNotMatch(
    cardSource,
    /style=\{\{\s*width:\s*`\$\{Math\.round\(progress/,
  );
});

test("continuous KDS motion stays on compositor properties", () => {
  assert.match(
    cardSource,
    /style=\{\{ transform: `scaleX\(\$\{progress\}\)` \}\}/,
  );
  assert.match(performanceStyles, /transform-origin:\s*left center/);
  assert.match(performanceStyles, /transition:\s*transform 1s linear/);
  assert.doesNotMatch(performanceStyles, /transition:\s*width/i);

  const keyframes = [
    ...performanceStyles.matchAll(/@keyframes[\s\S]*?\n\}/g),
  ].map(([block]) => block);
  assert.ok(keyframes.length >= 2);
  for (const block of keyframes) {
    assert.doesNotMatch(block, /box-shadow\s*:/i);
    assert.doesNotMatch(block, /\bwidth\s*:/i);
  }
});

test("urgency signal and progress honor reduced motion", () => {
  assert.match(
    performanceStyles,
    /@media \(prefers-reduced-motion:\s*reduce\)/,
  );
  assert.match(
    performanceStyles,
    /\.production-board-kds \.production-prep-bar > span\s*\{[\s\S]*?transition:\s*none/,
  );
  assert.match(
    performanceStyles,
    /\.production-ticket:has\(\.production-ticket-time\.age-late\)::after/,
  );
});
