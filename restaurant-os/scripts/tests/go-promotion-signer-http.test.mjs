import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GoPromotionSignerHttpError,
  createGitHubOidcReceiptSigner,
} from "../lib/go-promotion-signer-http.mjs";

const OIDC_REQUEST_TOKEN = "github-oidc-request-token-never-log";
const OIDC_JWT = `${"a".repeat(12)}.${"b".repeat(12)}.${"c".repeat(12)}`;
const OIDC_URL =
  "https://pipelines.actions.githubusercontent.com/example/idtoken?api-version=2.0";
const SIGNER_URL = "https://promotion-signer.example.com/v1/sign";
const SIGNER_AUDIENCE = "https://promotion-signer.example.com";

function signer(fetcher) {
  return createGitHubOidcReceiptSigner(
    {
      audience: SIGNER_AUDIENCE,
      endpoint: SIGNER_URL,
      oidcRequestToken: OIDC_REQUEST_TOKEN,
      oidcRequestUrl: OIDC_URL,
    },
    { fetcher },
  );
}

test("exposes only an asynchronous sign operation and exchanges GitHub OIDC per signature", async () => {
  const calls = [];
  const value = {
    algorithm: "Ed25519",
    keyId: "go-key",
    keyVersion: 7,
    signedDigest: `sha256:${"d".repeat(64)}`,
    value: "signature",
  };
  const receiptSigner = signer(async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1
      ? new Response(JSON.stringify({ value: OIDC_JWT }), { status: 200 })
      : new Response(JSON.stringify(value), { status: 200 });
  });

  assert.deepEqual(Object.keys(receiptSigner), ["sign"]);
  const pending = receiptSigner.sign({
    algorithm: "Ed25519",
    payloadBase64: "e30=",
  });
  assert.equal(pending instanceof Promise, true);
  assert.deepEqual(await pending, value);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.method, "GET");
  assert.equal(
    calls[0].options.headers.Authorization,
    `Bearer ${OIDC_REQUEST_TOKEN}`,
  );
  assert.equal(
    new URL(calls[0].url).searchParams.get("audience"),
    SIGNER_AUDIENCE,
  );
  assert.equal(calls[1].url, SIGNER_URL);
  assert.equal(calls[1].options.method, "POST");
  assert.equal(calls[1].options.headers.Authorization, `Bearer ${OIDC_JWT}`);
  assert.equal(JSON.parse(calls[1].options.body).payloadBase64, "e30=");
});

test("fails closed without reflecting OIDC, Authorization or upstream bodies", async () => {
  const secrets = [OIDC_REQUEST_TOKEN, OIDC_JWT, "upstream-super-secret"];
  const cases = [
    async () => new Response('{"value":"bad"}', { status: 200 }),
    async () =>
      new Response("upstream-super-secret", {
        status: 503,
        headers: { Authorization: `Bearer ${OIDC_JWT}` },
      }),
  ];
  for (const fetcher of cases) {
    let error;
    try {
      await signer(fetcher).sign({ algorithm: "Ed25519" });
    } catch (caught) {
      error = caught;
    }
    assert.equal(error instanceof GoPromotionSignerHttpError, true);
    const serialized = JSON.stringify({
      code: error.code,
      message: error.message,
      name: error.name,
    });
    for (const secret of secrets)
      assert.equal(serialized.includes(secret), false);
  }

  let call = 0;
  let signerError;
  try {
    await signer(async () => {
      call += 1;
      return call === 1
        ? new Response(JSON.stringify({ value: OIDC_JWT }), { status: 200 })
        : new Response("upstream-super-secret", { status: 503 });
    }).sign({ algorithm: "Ed25519" });
  } catch (caught) {
    signerError = caught;
  }
  assert.equal(signerError.code, "SIGNER_HTTP_STATUS_INVALID");
  assert.equal(
    JSON.stringify(signerError).includes("upstream-super-secret"),
    false,
  );
});

test("bounds signer responses even when content-length is absent", async () => {
  let call = 0;
  await assert.rejects(
    signer(async () => {
      call += 1;
      return call === 1
        ? new Response(JSON.stringify({ value: OIDC_JWT }), { status: 200 })
        : new Response(JSON.stringify({ value: "x".repeat(20 * 1024) }), {
            status: 200,
          });
    }).sign({ algorithm: "Ed25519" }),
    (error) => error.code === "SIGNER_RESPONSE_TOO_LARGE",
  );
});

test("rejects redirectable, local and credential-bearing endpoints", () => {
  const credentialBearingEndpoint = new URL(
    "https://promotion-signer.example.com/v1/sign",
  );
  credentialBearingEndpoint.username = "user";
  credentialBearingEndpoint.password = "pass";

  for (const endpoint of [
    "http://promotion-signer.example.com/v1/sign",
    "https://localhost/v1/sign",
    "https://127.0.0.1/v1/sign",
    credentialBearingEndpoint.href,
    "https://promotion-signer.example.com:8443/v1/sign",
    "https://promotion-signer.example.com/v1/sign?next=evil",
  ]) {
    assert.throws(
      () =>
        createGitHubOidcReceiptSigner({
          audience: "mawall-go-promotion",
          endpoint,
          oidcRequestToken: OIDC_REQUEST_TOKEN,
          oidcRequestUrl: OIDC_URL,
        }),
      (error) => error.code === "SIGNER_ENDPOINT_INVALID",
    );
  }
});

test("refuses to mint OIDC for an endpoint outside the exact audience origin", () => {
  let fetches = 0;
  assert.throws(
    () =>
      createGitHubOidcReceiptSigner(
        {
          audience: SIGNER_AUDIENCE,
          endpoint: "https://attacker.example/v1/sign",
          oidcRequestToken: OIDC_REQUEST_TOKEN,
          oidcRequestUrl: OIDC_URL,
        },
        {
          fetcher: async () => {
            fetches += 1;
            throw new Error("must not fetch");
          },
        },
      ),
    (error) => error.code === "SIGNER_AUDIENCE_ENDPOINT_MISMATCH",
  );
  assert.equal(fetches, 0);
});

test("does not follow redirects from OIDC or signer services", async () => {
  const response = new Response("", {
    status: 302,
    headers: { location: "https://attacker.example/steal" },
  });
  await assert.rejects(
    signer(async () => response).sign({ algorithm: "Ed25519" }),
    (error) => error.code === "GITHUB_OIDC_HTTP_STATUS_INVALID",
  );

  let call = 0;
  await assert.rejects(
    signer(async () => {
      call += 1;
      return call === 1
        ? new Response(JSON.stringify({ value: OIDC_JWT }), { status: 200 })
        : response;
    }).sign({ algorithm: "Ed25519" }),
    (error) => error.code === "SIGNER_HTTP_STATUS_INVALID",
  );
});
