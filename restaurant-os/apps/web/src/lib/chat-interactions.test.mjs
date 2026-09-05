import assert from "node:assert/strict";
import test from "node:test";
import {
  retryQuestionForTurn,
  chatHistoryState,
  createLatestChatOperation,
} from "./chat-interactions.js";

test("retry remains attached to Q1 after a different Q2 is sent", () => {
  const turns = [
    { error: true, retryQuestion: " Q1 " },
    { error: false, retryQuestion: "Q2" },
  ];
  assert.equal(retryQuestionForTurn(turns[0]), "Q1");
  assert.equal(retryQuestionForTurn(turns[1]), "");
  assert.equal(retryQuestionForTurn({ error: true }), "");
});

test("history distinguishes missing permission and failure from empty or cached data", () => {
  assert.equal(chatHistoryState({ isLoading: true }), "loading");
  assert.equal(chatHistoryState({ data: [] }), "empty");
  assert.equal(chatHistoryState({ data: [{ id: "1" }] }), "ready");
  assert.equal(
    chatHistoryState({ isError: true, error: { status: 500 } }),
    "error",
  );
  assert.equal(
    chatHistoryState({
      isError: true,
      error: { status: 403 },
      data: [{ id: "1" }],
    }),
    "forbidden",
  );
});

test("a slow previous conversation cannot replace the last selection", async () => {
  const selections = createLatestChatOperation();
  let finishFirst;
  const first = selections.run(
    () =>
      new Promise((resolve) => {
        finishFirst = resolve;
      }),
  );
  const second = await selections.run(async () => "second");
  finishFirst("first");
  assert.deepEqual(second, { status: "success", value: "second" });
  assert.deepEqual(await first, { status: "stale" });
});

test("closing the history invalidates pending success and failure without rejection", async () => {
  const selections = createLatestChatOperation();
  let reject;
  const request = selections.run(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  selections.invalidate();
  reject(new Error("network"));
  assert.deepEqual(await request, { status: "stale" });
  const error = new Error("offline");
  assert.deepEqual(
    await selections.run(async () => {
      throw error;
    }),
    { status: "error", error },
  );
});
