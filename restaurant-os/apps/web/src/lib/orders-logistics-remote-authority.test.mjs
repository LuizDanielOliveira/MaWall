import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "./remote-data-state.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const detail = read("../components/orders/OrderDetailPanel.tsx");
const center = read("../components/orders/OrdersCenter.tsx");

test("logistics has a localized honest boundary for loading, outage and stale cache", () => {
  assert.match(
    detail,
    /const logisticsState = isChannelOrder[\s\S]*?deriveRemoteDataState\(/,
  );
  assert.match(
    detail,
    /<RemoteDataBoundary[\s\S]*?state=\{logisticsState\}[\s\S]*?surface="order-logistics"[\s\S]*?blockInteractionWhenStale/,
  );
  assert.doesNotMatch(detail, /logisticsQuery\.isError\s*\?/);

  for (const error of [
    { kind: "unavailable", status: 500 },
    { kind: "malformed", status: 502, code: "invalid_content_type" },
  ]) {
    assert.equal(
      deriveRemoteDataState({
        signals: [{ isError: true, error }],
        hasData: false,
        isEmpty: false,
        online: true,
      }),
      "unavailable",
    );
    assert.equal(
      deriveRemoteDataState({
        signals: [{ isError: true, error, dataUpdatedAt: 1 }],
        hasData: true,
        isEmpty: false,
        online: true,
      }),
      "stale-refetch",
    );
  }
});

test("stale and failed logistics can never authorize delivery verification", () => {
  const canVerifyDeliveryCode = (orderAuthorityKnown, logisticsState) =>
    orderAuthorityKnown && isRemoteAuthorityKnown(logisticsState);

  for (const state of [
    "initial-loading",
    "stale-refetch",
    "offline-stale",
    "failed",
    "unavailable",
  ]) {
    assert.equal(canVerifyDeliveryCode(true, state), false, state);
  }
  assert.equal(canVerifyDeliveryCode(true, "ready"), true);
  assert.equal(canVerifyDeliveryCode(false, "ready"), false);

  assert.match(
    detail,
    /const channelCommandAuthorityKnown =\s*remoteAuthorityKnown && logisticsAuthorityKnown/,
  );
  assert.match(center, /remoteAuthorityKnown=\{orderAuthorityKnown\}/);
  assert.match(
    detail,
    /disabled=\{[\s\S]*?!channelCommandAuthorityKnown[\s\S]*?dropVerify\.isPending/,
  );
  assert.match(
    detail,
    /if \(!channelCommandAuthorityKnown\) return;\s*dropVerify\.mutate/,
  );
});

test("channel mutations and tracking are guarded at execution time", () => {
  for (const apiCall of [
    "api.validatePickupCode",
    "api.verifyDeliveryCode",
    "api.respondChannelDispute",
    "api.notifyChannelOrderReady",
  ]) {
    const callAt = detail.indexOf(apiCall);
    assert.notEqual(callAt, -1, apiCall);
    assert.match(
      detail.slice(Math.max(0, callAt - 260), callAt),
      /if \(!channelCommandAuthorityKnown\)/,
      apiCall,
    );
  }

  assert.match(
    detail,
    /const trackingQuery = useQuery\([\s\S]*?queryFn: \(\) => \{\s*if \(!channelCommandAuthorityKnown\)[\s\S]*?api\.fetchChannelOrderTracking/,
  );
  assert.match(
    detail,
    /onClick=\{\(\) => \{\s*if \(!channelCommandAuthorityKnown\) return;[\s\S]*?setTrackingRequested/,
  );
  assert.match(
    detail,
    /function respondDispute[\s\S]*?if \(!channelCommandAuthorityKnown/,
  );
  assert.match(
    detail,
    /const canNotifyReady =\s*[\s\S]*?channelCommandAuthorityKnown &&/,
  );
});
