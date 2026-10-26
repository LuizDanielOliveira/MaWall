import assert from "node:assert/strict";
import test from "node:test";
import { campaignTouch, campaignReceiptBody, CAMPAIGN_TOUCH_TTL_MS } from "./marketing-attribution.ts";

function memory() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); }, values };
}
const token = "a".repeat(48);
const receipt = "B".repeat(43);

test("campaign survives navigation only in its store and has a bounded lifetime", () => {
  const storage = memory();
  assert.deepEqual(campaignTouch("pizza", `?mc=${token}`, storage, 100), { token, seenAt: 100 });
  assert.deepEqual(campaignTouch("pizza", "", storage, 101), { token, seenAt: 100 });
  assert.equal(campaignTouch("burger", "", storage, 101), null);
  assert.equal(campaignTouch("pizza", "", storage, 100 + CAMPAIGN_TOUCH_TTL_MS), null);
});

test("re-rendering the same incoming link does not extend its attribution window", () => {
  const storage = memory();
  campaignTouch("pizza", `?mc=${token}`, storage, 100);
  assert.equal(campaignTouch("pizza", `?mc=${token}`, storage, 200)?.seenAt, 100);
});

test("explicit invalid or repeated tokens clear earlier attribution instead of miscrediting it", () => {
  for (const search of ["?mc=", "?mc=wrong", `?mc=${token}&mc=${token}`, `?mc=${"A".repeat(48)}`, "?mc=<script>"]) {
    const storage = memory(); campaignTouch("pizza", `?mc=${token}`, storage, 100);
    assert.equal(campaignTouch("pizza", search, storage, 101), null);
    assert.equal(campaignTouch("pizza", "", storage, 102), null);
  }
});

test("broken storage and corrupted or future entries never throw or manufacture a receipt", () => {
  const storage = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
  assert.deepEqual(campaignTouch("pizza", `?mc=${token}`, storage, 100), { token, seenAt: 100 });
  assert.equal(campaignTouch("pizza", "", storage, 100), null);
  for (const raw of ["{", "null", "[]", `${token}:999`, `${token}:-1`, `${token}:9007199254740992`, `${token}:50:extra`, "x:50"]) {
    const store = memory(); store.setItem("mawall:campaign:pizza", raw);
    assert.equal(campaignTouch("pizza", "", store, 100), null);
  }
});

test("only the public campaign is stored; receipt credentials exist only in the POST body", () => {
  const storage = memory(); const touch = campaignTouch("pizza", `?mc=${token}`, storage, 100);
  assert.deepEqual(campaignReceiptBody(touch, receipt, 100), { campaignToken: token, trackingToken: receipt });
  assert.equal(campaignReceiptBody(touch, "invalid"), null);
  assert.equal(campaignReceiptBody(null, receipt), null);
  assert.equal(campaignReceiptBody(touch, null), null);
  assert.ok([...storage.values.values()].every(value => !value.includes(receipt)));
});

test("an open visit cannot renew attribution after 24h, even when storage is unavailable", () => {
  for (const storage of [memory(), null]) {
    const enteredAt = 100;
    const search = `?mc=${token}`;
    campaignTouch("pizza", search, storage, enteredAt);
    const touchAtReceipt = campaignTouch("pizza", search, storage, enteredAt);
    assert.ok(campaignReceiptBody(touchAtReceipt, receipt, enteredAt + CAMPAIGN_TOUCH_TTL_MS - 1));
    assert.equal(campaignReceiptBody(touchAtReceipt, receipt, enteredAt + CAMPAIGN_TOUCH_TTL_MS), null);
    assert.equal(campaignReceiptBody(touchAtReceipt, receipt, enteredAt - 1), null);
    // A genuinely new visit can start a new window; re-rendering cannot.
    const nextVisit = campaignTouch("pizza", search, storage, enteredAt + CAMPAIGN_TOUCH_TTL_MS);
    assert.ok(campaignReceiptBody(nextVisit, receipt, enteredAt + CAMPAIGN_TOUCH_TTL_MS));
  }
});
