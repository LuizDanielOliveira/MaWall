import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  WEB_PUBLIC_CONFIG_KEYS,
  publicConfigFingerprint as webPublicConfigFingerprint,
  publicConfigInputs as webPublicConfigInputs,
} from "../../apps/web/src/lib/public-config-fingerprint.mjs";
import {
  MENU_PUBLIC_CONFIG_KEYS,
  publicConfigFingerprint as menuPublicConfigFingerprint,
  publicConfigInputs as menuPublicConfigInputs,
} from "../../apps/menu/public-config-fingerprint.mjs";

export const HERMETIC_VITE_PROFILE_ENV = "MAWALL_HERMETIC_VITE_PROFILE_JSON";
export const HERMETIC_VITE_PROFILE_SCHEMA_VERSION = 1;
export const HERMETIC_VITE_PROFILE_ID = "rel00-beta-v1";
export const HERMETIC_VITE_DISABLED_ENV_PREFIX =
  "MAWALL_VITE_AUTOMATIC_ENV_DISABLED_";
export const HERMETIC_VITE_ENV_DIRECTORY = fileURLToPath(
  new URL("./hermetic-vite-env/", import.meta.url),
);

const FULL_SHA = /^[0-9a-f]{40}$/u;
const FINGERPRINT = /^sha256:[0-9a-f]{16}$/u;
const SERVER_CREDENTIAL = /^(?:sk|tk)\./u;

// These variables are sufficient to execute the already-installed Node/pnpm
// toolchain on Windows, Linux, and macOS. Build inputs, provider credentials,
// NODE_OPTIONS, npm user configuration, and every inherited VITE_* value are
// deliberately absent.
export const HERMETIC_CHILD_ENV_ALLOWLIST = Object.freeze([
  "APPDATA",
  "COMSPEC",
  "COREPACK_HOME",
  "HOME",
  "LANG",
  "LC_ALL",
  "LOCALAPPDATA",
  "NUMBER_OF_PROCESSORS",
  "PATH",
  "PATHEXT",
  "PNPM_HOME",
  "PROCESSOR_ARCHITECTURE",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "TZ",
  "USERPROFILE",
  "WINDIR",
]);

function webConnectSources(env) {
  const sources = new Set(["'self'", "https:", "wss:"]);
  for (const key of ["VITE_API_URL", "VITE_REALTIME_URL", "VITE_SOCKET_URL"]) {
    const value = env[key];
    if (!value) continue;
    try {
      const url = new URL(value);
      sources.add(url.origin);
      sources.add(`ws://${url.host}`);
      sources.add(`wss://${url.host}`);
    } catch {
      // The application has the same fail-soft CSP behavior for an invalid URL.
    }
  }
  return [...sources];
}

function webContentSecurityPolicy(env) {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' https://api.mapbox.com",
    "style-src 'self' 'unsafe-inline' https://api.mapbox.com",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' https:",
    `connect-src ${webConnectSources(env).join(" ")}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/**
 * Payment provider origins. These mirror `CARD_SDK_ORIGIN` and
 * `CARD_API_ORIGIN` in `apps/menu/vite.config.ts` and in
 * `apps/menu/src/state/card-tokenization.ts`. The storefront tokenizes the card
 * inside the browser against the receiving account's public key, so the
 * provider's library must be served from the provider's own domain — bundling
 * it would put the integrity of the code that touches the card on us, which is
 * what pulls the company into PCI-DSS scope. With Secure Fields it would also
 * mean serving the iframes' own document from OUR origin, dismantling the
 * isolation that makes them safer than plain inputs in the first place.
 *
 * A contract test compares these literals against the app's, because a mismatch
 * here fails the hermetic build with HERMETIC_VITE_MENU_CSP_MISMATCH — and a
 * red hermetic build is the furthest possible distance between the failure and
 * its cause.
 *
 * THE SECOND ORIGIN IS NEW, and it is not decoration. The PagBank SDK encrypted
 * locally: one origin covered everything. The Mercado Pago SDK does not —
 * `getPaymentMethods` and `createCardToken` are NETWORK calls to the provider's
 * API, and that is where the token is minted. Without this host in
 * `connect-src` the form mounts, the iframes appear, the customer types
 * everything, and the tap on "Pay" dies in the browser without a byte reaching
 * the network: the worst possible moment to discover a missing directive.
 */
const MENU_CARD_SDK_ORIGIN = "https://sdk.mercadopago.com";
// Mirrors `PAGBANK_SDK_ORIGIN` in apps/menu/vite.config.ts (PagBank card SDK).
const MENU_PAGBANK_SDK_ORIGIN = "https://assets.pagseguro.com.br";
const MENU_CARD_API_ORIGIN = "https://api.mercadopago.com";

/*
 * THE TWO FIELD ORIGINS — found by measuring, not by reading.
 *
 * The paragraph above says the SDK needs two origins. It needed four, and
 * nobody knew because nobody had opened this storefront in a real browser. When
 * someone finally did, the card form rendered and **would not accept a single
 * keystroke** — no payment error at all, because nothing got near paying.
 *
 * The SDK does not serve the secure-field documents from its CDN. Before
 * creating each iframe it preflights with `fetch` and points the iframe `src`
 * at whichever URL answered: in production `secure-fields.mercadopago.com`,
 * falling back to `api-static.mercadopago.com/secure-fields`. Both belong in
 * `connect-src` (the preflight is a fetch) AND in `frame-src` (the src comes
 * from whichever answered — the fallback included, which is used precisely when
 * the first one fails and nobody is watching).
 */
const MENU_CARD_FIELDS_ORIGIN = "https://secure-fields.mercadopago.com";
const MENU_CARD_ASSETS_ORIGIN = "https://api-static.mercadopago.com";
const MENU_CARD_FRAME_ORIGINS = [
  MENU_CARD_FIELDS_ORIGIN,
  MENU_CARD_ASSETS_ORIGIN,
];

/*
 * THE ANTI-FRAUD ORIGIN — and it does not carry "mercadopago" in its name.
 *
 * security.js loaded, ran, and was blocked by this very policy before it
 * collected anything: an XHR to `/jms/lgz/background/etid` (connect-src) and an
 * iframe at `/jms/lgz/background?dps=armor` (frame-src), both on the same host.
 *
 * The loader only names `api.mercadopago.com`; the real hosts live in the
 * WIDGET it fetches via `POST /v1/device_sessions/web_device` and executes
 * inline. Reading only the loader is stopping short of the end of the chain.
 */
const MENU_CARD_DEVICE_ORIGIN = "https://www.mercadolibre.com";

/*
 * The two of them, on ONE line, and the formatting is load-bearing.
 *
 * The contract test in `apps/menu/src/state/card-tokenization.test.ts` reads
 * this file as TEXT and looks for the two names side by side — it cannot parse
 * JavaScript, and a multi-line `new Set([...])` hides them from it. Keeping the
 * pair in a named constant satisfies the test without a line that prettier
 * would wrap right back apart, and it says what the pair IS: the provider's two
 * origins, which always travel together in `connect-src`.
 */
const MENU_CARD_ORIGINS = [MENU_CARD_SDK_ORIGIN, MENU_CARD_API_ORIGIN];

function menuContentSecurityPolicy(env) {
  const connectSources = new Set([
    "'self'",
    ...MENU_CARD_ORIGINS,
    ...MENU_CARD_FRAME_ORIGINS,
    MENU_CARD_DEVICE_ORIGIN,
  ]);
  if (env.VITE_API_URL) {
    try {
      connectSources.add(new URL(env.VITE_API_URL).origin);
    } catch {
      // A relative or invalid URL is intentionally covered by 'self'.
    }
  }
  return [
    "default-src 'self'",
    `script-src 'self' ${MENU_CARD_SDK_ORIGIN} https://challenges.cloudflare.com ${MENU_PAGBANK_SDK_ORIGIN}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "media-src 'self' https:",
    "font-src 'self' data:",
    `connect-src ${[...connectSources].join(" ")}`,
    // The three Secure Fields iframes are born from these origins. The card
    // number, expiry and security code live inside documents served by the
    // provider — never by us, and never inside our JavaScript's reach. The CDN
    // stays listed because the SDK itself is framed from it; the field
    // documents come from the other two. See MENU_CARD_FIELDS_ORIGIN.
    `frame-src ${[MENU_CARD_SDK_ORIGIN, ...MENU_CARD_FRAME_ORIGINS, MENU_CARD_DEVICE_ORIGIN].join(" ")} https://challenges.cloudflare.com`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
}

function applicationProfile({
  publicEnv,
  keys,
  contentSecurityPolicy,
  fingerprint,
}) {
  const normalizedPublicEnv = Object.fromEntries(
    keys.map((key) => [key, publicEnv[key] ?? ""]),
  );
  const csp = contentSecurityPolicy(normalizedPublicEnv);
  return Object.freeze({
    publicEnv: Object.freeze(normalizedPublicEnv),
    contentSecurityPolicy: csp,
    expectedFingerprint: fingerprint(
      applicationPublicConfigInputs(normalizedPublicEnv, keys, csp),
    ),
  });
}

function applicationPublicConfigInputs(publicEnv, keys, csp) {
  if (keys === WEB_PUBLIC_CONFIG_KEYS) {
    return webPublicConfigInputs(publicEnv, keys, csp);
  }
  return menuPublicConfigInputs(publicEnv, keys, csp);
}

const WEB_BETA_PROFILE = applicationProfile({
  publicEnv: {
    VITE_API_URL: "",
    VITE_REALTIME_URL: "",
    VITE_SOCKET_URL: "",
    VITE_STOREFRONT_ORIGIN: "",
    VITE_RUM_SAMPLE_RATE: "",
  },
  keys: WEB_PUBLIC_CONFIG_KEYS,
  contentSecurityPolicy: webContentSecurityPolicy,
  fingerprint: webPublicConfigFingerprint,
});

const MENU_BETA_PROFILE = applicationProfile({
  publicEnv: {
    VITE_API_URL: "",
    // External Mapbox activation is deliberately outside the beta artifact.
    VITE_MAPBOX_PUBLIC_TOKEN: "",
    VITE_RUM_SAMPLE_RATE: "",
  },
  keys: MENU_PUBLIC_CONFIG_KEYS,
  contentSecurityPolicy: menuContentSecurityPolicy,
  fingerprint: menuPublicConfigFingerprint,
});

export const RELEASE_BETA_VITE_PROFILE = Object.freeze({
  schemaVersion: HERMETIC_VITE_PROFILE_SCHEMA_VERSION,
  profileId: HERMETIC_VITE_PROFILE_ID,
  applications: Object.freeze({
    web: WEB_BETA_PROFILE,
    menu: MENU_BETA_PROFILE,
  }),
});

export function validateHermeticViteProfile(profile) {
  const problems = [];
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    return ["HERMETIC_VITE_PROFILE_NOT_OBJECT"];
  }
  if (profile.schemaVersion !== HERMETIC_VITE_PROFILE_SCHEMA_VERSION) {
    problems.push("HERMETIC_VITE_PROFILE_SCHEMA_INVALID");
  }
  if (profile.profileId !== HERMETIC_VITE_PROFILE_ID) {
    problems.push("HERMETIC_VITE_PROFILE_ID_INVALID");
  }
  const expectedApplications = {
    web: WEB_PUBLIC_CONFIG_KEYS,
    menu: MENU_PUBLIC_CONFIG_KEYS,
  };
  const applicationNames = Object.keys(profile.applications ?? {}).sort();
  if (
    applicationNames.join(",") !==
    Object.keys(expectedApplications).sort().join(",")
  ) {
    problems.push("HERMETIC_VITE_APPLICATION_CATALOG_INVALID");
  }

  for (const [application, keys] of Object.entries(expectedApplications)) {
    const entry = profile.applications?.[application];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push(`HERMETIC_VITE_APPLICATION_INVALID:${application}`);
      continue;
    }
    const actualKeys = Object.keys(entry.publicEnv ?? {}).sort();
    const expectedKeys = [...keys].sort();
    if (actualKeys.join(",") !== expectedKeys.join(",")) {
      problems.push(`HERMETIC_VITE_PUBLIC_KEYS_INVALID:${application}`);
    }
    for (const key of expectedKeys) {
      const value = entry.publicEnv?.[key];
      if (typeof value !== "string") {
        problems.push(
          `HERMETIC_VITE_PUBLIC_VALUE_INVALID:${application}:${key}`,
        );
      } else if (SERVER_CREDENTIAL.test(value)) {
        problems.push(`HERMETIC_VITE_SERVER_CREDENTIAL:${application}:${key}`);
      }
    }
    if (
      typeof entry.contentSecurityPolicy !== "string" ||
      entry.contentSecurityPolicy === ""
    ) {
      problems.push(`HERMETIC_VITE_CSP_INVALID:${application}`);
    }
    if (!FINGERPRINT.test(entry.expectedFingerprint ?? "")) {
      problems.push(`HERMETIC_VITE_FINGERPRINT_FORMAT_INVALID:${application}`);
    }
    if (
      entry.publicEnv &&
      typeof entry.contentSecurityPolicy === "string" &&
      FINGERPRINT.test(entry.expectedFingerprint ?? "")
    ) {
      const expectedCsp =
        application === "web"
          ? webContentSecurityPolicy(entry.publicEnv)
          : menuContentSecurityPolicy(entry.publicEnv);
      if (entry.contentSecurityPolicy !== expectedCsp) {
        problems.push(`HERMETIC_VITE_CSP_MISMATCH:${application}`);
      }
      const expectedFingerprint =
        application === "web"
          ? webPublicConfigFingerprint(
              webPublicConfigInputs(entry.publicEnv, keys, expectedCsp),
            )
          : menuPublicConfigFingerprint(
              menuPublicConfigInputs(entry.publicEnv, keys, expectedCsp),
            );
      if (entry.expectedFingerprint !== expectedFingerprint) {
        problems.push(`HERMETIC_VITE_FINGERPRINT_MISMATCH:${application}`);
      }
    }
  }
  return problems;
}

export function expectedHermeticViteFingerprints(
  profile = RELEASE_BETA_VITE_PROFILE,
) {
  assertValidProfile(profile);
  return Object.freeze({
    "restaurant-os-web": profile.applications.web.expectedFingerprint,
    "restaurant-os-menu": profile.applications.menu.expectedFingerprint,
  });
}

export function createHermeticViteBuildEnvironment({
  parentEnv = process.env,
  candidateSha,
  profile = RELEASE_BETA_VITE_PROFILE,
} = {}) {
  const normalizedSha = String(candidateSha ?? "")
    .trim()
    .toLowerCase();
  if (!FULL_SHA.test(normalizedSha)) {
    throw new Error("HERMETIC_VITE_CANDIDATE_SHA_INVALID");
  }
  assertValidProfile(profile);
  assertEmptyViteEnvDirectory();

  const allowed = new Set(
    HERMETIC_CHILD_ENV_ALLOWLIST.map((name) => name.toUpperCase()),
  );
  const environment = {};
  for (const [name, value] of Object.entries(parentEnv ?? {})) {
    if (value === undefined) continue;
    const normalizedName = name.toUpperCase();
    if (normalizedName.startsWith("VITE_")) continue;
    if (allowed.has(normalizedName)) environment[name] = String(value);
  }

  // These are fixed release inputs, never inherited values.
  environment.APP_GIT_SHA = normalizedSha;
  environment.RELEASE_CANDIDATE = "true";
  environment.NODE_ENV = "production";
  environment.CI = "true";
  environment.NO_COLOR = "1";
  environment[HERMETIC_VITE_PROFILE_ENV] = JSON.stringify(profile);
  return environment;
}

export async function validateHermeticViteArtifacts({
  projectRoot,
  profile = RELEASE_BETA_VITE_PROFILE,
} = {}) {
  assertValidProfile(profile);
  if (!projectRoot) throw new Error("HERMETIC_VITE_PROJECT_ROOT_REQUIRED");
  const expected = expectedHermeticViteFingerprints(profile);
  const artifacts = [
    {
      service: "restaurant-os-web",
      path: `${projectRoot}/apps/web/dist/version.json`,
    },
    {
      service: "restaurant-os-menu",
      path: `${projectRoot}/apps/menu/dist/version.json`,
    },
  ];
  const validated = [];
  for (const artifact of artifacts) {
    let manifest;
    try {
      manifest = JSON.parse(await readFile(artifact.path, "utf8"));
    } catch {
      throw new Error(`HERMETIC_VITE_ARTIFACT_UNREADABLE:${artifact.service}`);
    }
    if (manifest?.service !== artifact.service) {
      throw new Error(
        `HERMETIC_VITE_ARTIFACT_SERVICE_INVALID:${artifact.service}`,
      );
    }
    if (manifest.configFingerprint !== expected[artifact.service]) {
      throw new Error(
        `HERMETIC_VITE_ARTIFACT_FINGERPRINT_MISMATCH:${artifact.service}`,
      );
    }
    validated.push({
      service: artifact.service,
      configFingerprint: manifest.configFingerprint,
    });
  }
  return validated;
}

export function hermeticViteConfigProblems(source, application) {
  const problems = [];
  const requiredFragments = [
    HERMETIC_VITE_PROFILE_ENV,
    HERMETIC_VITE_DISABLED_ENV_PREFIX,
    "HERMETIC_VITE_ENV_DIRECTORY",
    "envDir:",
    "envPrefix:",
    "explicitPublicDefines",
    "expectedFingerprint",
    "contentSecurityPolicy",
  ];
  for (const fragment of requiredFragments) {
    if (!source.includes(fragment)) {
      problems.push(
        `HERMETIC_VITE_CONFIG_FRAGMENT_MISSING:${application}:${fragment}`,
      );
    }
  }
  if (!/hermetic\?\.publicEnv\s*\?\?/u.test(source)) {
    problems.push(`HERMETIC_VITE_PROFILE_NOT_AUTHORITATIVE:${application}`);
  }
  if (
    !/Object\.keys\(process\.env\)[\s\S]*startsWith\(['"]VITE_['"]\)/u.test(
      source,
    )
  ) {
    problems.push(`HERMETIC_VITE_INHERITED_ENV_NOT_REJECTED:${application}`);
  }
  return problems;
}

function assertValidProfile(profile) {
  const problems = validateHermeticViteProfile(profile);
  if (problems.length > 0) throw new Error(problems.join(";"));
}

function assertEmptyViteEnvDirectory() {
  const forbidden = readdirSync(HERMETIC_VITE_ENV_DIRECTORY).filter((name) =>
    /^\.env(?:\.|$)/u.test(name),
  );
  if (forbidden.length > 0) {
    throw new Error(
      `HERMETIC_VITE_ENV_DIRECTORY_DIRTY:${forbidden.sort().join(",")}`,
    );
  }
}
