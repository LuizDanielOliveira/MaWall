import assert from "node:assert/strict";
import test from "node:test";
import { failedChunkRetryUrl } from "./lazy-recovery.ts";

const origin = "https://pedir.mawall.com.br";
const failure = (url: string) =>
  new TypeError(`Failed to fetch dynamically imported module: ${url}`);

test("failed own chunk receives one fresh URL per explicit attempt", () => {
  const path = `${origin}/assets/AddressStep-j8IwwKwm.js`;
  assert.equal(
    failedChunkRetryUrl(failure(path), "AddressStep", origin, 1),
    `${path}?mawall_retry=1`,
  );
  assert.equal(
    failedChunkRetryUrl(
      failure(`${path}?mawall_retry=1`),
      "AddressStep",
      origin,
      2,
    ),
    `${path}?mawall_retry=2`,
  );
});

test("an error cannot make retry import other origins, screens, paths or credentials", () => {
  for (const url of [
    "https://evil.example/assets/AddressStep-j8IwwKwm.js",
    `${origin}/assets/CheckoutScreen-j8IwwKwm.js`,
    `${origin}/api/AddressStep-j8IwwKwm.js`,
    `${origin}/assets/AddressStep-j8IwwKwm.css`,
    `${origin}/assets/AddressStep-j8IwwKwm.js?token=secret`,
    `${origin}/assets/AddressStep-j8IwwKwm.js#fragment`,
    "https://user:password@pedir.mawall.com.br/assets/AddressStep-j8IwwKwm.js",
    `${origin}/assets/../AddressStep-j8IwwKwm.js`,
    `${origin}/assets/%41ddressStep-j8IwwKwm.js`,
    "javascript:alert(1)",
    "data:text/javascript,alert(1)",
    "/assets/AddressStep-j8IwwKwm.js",
  ])
    assert.equal(
      failedChunkRetryUrl(failure(url), "AddressStep", origin, 1),
      null,
      url,
    );
});

test("ordinary render errors, CSS preloads and missing origin do not produce imports", () => {
  for (const error of [
    new RangeError("invalid date"),
    new Error("Unable to preload CSS for /assets/AddressStep-j8IwwKwm.css"),
    {
      message: `Failed to fetch dynamically imported module: ${origin}/assets/AddressStep-j8IwwKwm.js`,
    },
  ])
    assert.equal(failedChunkRetryUrl(error, "AddressStep", origin, 1), null);
  assert.equal(
    failedChunkRetryUrl(
      failure(`${origin}/assets/AddressStep-j8IwwKwm.js`),
      "AddressStep",
      null,
      1,
    ),
    null,
  );
});
