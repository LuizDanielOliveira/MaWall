import { createHash } from "node:crypto";

export const LAB_EPOCH = "2026-10-13T15:00:00.000Z";
export const LAB_SCENARIOS = Object.freeze({
  admin: {
    task: "Selecione os três primeiros produtos apenas pelo teclado e disponibilize-os. Um item terá 403; confira o resultado, restaure a permissão sintética no laboratório e retome.",
    expected: [
      "keyboard-select-three",
      "resume-preview",
      "confirm",
      "read-partial-403",
      "restore-fixture-permission",
      "retry",
      "three-available",
    ],
  },
  checkout: {
    task: "Faça um pedido de retirada com Pix sintético. Antes de enviar, avance 5 s no relógio do laboratório (barreira antirrobô). A primeira resposta se perde após o servidor de teste aceitar. Use Verificar o pedido sem duplicar. Não existe pagamento real.",
    expected: [
      "open-cart",
      "checkout",
      "synthetic-identity-and-consent",
      "submit-pix",
      "response-lost",
      "recover-same-request",
      "one-pending-order",
    ],
  },
  courier: {
    task: "Na segunda parada, toque Cheguei. A primeira resposta se perde. Confira o envio pendente pelo fluxo existente, sem iniciar outro comando.",
    expected: [
      "arrived",
      "response-lost",
      "read-uncertain-state",
      "reconcile-same-envelope",
      "one-arrival",
    ],
  },
});

export function labSeed(value = "agency-17-39") {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value))
    throw new Error("Seed must be 1–64 letters, digits, _ or -");
  return value;
}

/** A synthetic backend receipt store, deliberately outside the browser/UI. */
export class SyntheticReceiptLedger {
  #receipts = new Map();
  #targets = new Set();
  requests = [];
  effects = 0;

  apply({ key, body, target, makeReceipt }) {
    if (typeof key !== "string" || key.length < 8 || key.length > 240)
      throw new Error("Invalid synthetic idempotency key");
    const fingerprint = createHash("sha256")
      .update(body ?? "")
      .digest("hex");
    this.requests.push({
      keyHash: createHash("sha256").update(key).digest("hex"),
      fingerprint,
      target,
    });
    const old = this.#receipts.get(key);
    if (old) {
      if (old.fingerprint !== fingerprint || old.target !== target)
        throw new Error("Synthetic idempotency conflict");
      return { replay: true, receipt: structuredClone(old.receipt) };
    }
    if (this.#targets.has(target))
      throw new Error(
        "A different command tried to repeat an already applied synthetic effect",
      );
    const receipt = makeReceipt();
    this.#receipts.set(key, {
      fingerprint,
      target,
      receipt: structuredClone(receipt),
    });
    this.#targets.add(target);
    this.effects++;
    return { replay: false, receipt };
  }

  evidence() {
    return {
      requests: this.requests.length,
      effects: this.effects,
      distinctKeys: new Set(this.requests.map((r) => r.keyHash)).size,
      distinctBodies: new Set(this.requests.map((r) => r.fingerprint)).size,
    };
  }
}

export function notebookEnvironment(input) {
  if (!input || typeof input !== "object")
    throw new Error("Notebook environment is required");
  const field = (value, pattern, name) => {
    if (typeof value !== "string" || !pattern.test(value))
      throw new Error(`Invalid notebook environment.${name}`);
    return value;
  };
  const integer = (value, min, max, name) => {
    if (!Number.isSafeInteger(value) || value < min || value > max)
      throw new Error(`Invalid notebook environment.${name}`);
    return value;
  };
  return {
    browser: field(
      input.browser,
      /^(Chromium|Firefox|WebKit) \d{1,4}(\.\d{1,6}){0,3}$/,
      "browser",
    ),
    platform: field(input.platform, /^(win32|darwin|linux)$/, "platform"),
    architecture: field(
      input.architecture,
      /^(x64|arm64|ia32)$/,
      "architecture",
    ),
    node: field(input.node, /^v\d{1,3}\.\d{1,3}\.\d{1,3}$/, "node"),
    viewport: {
      width: integer(input.viewport?.width, 100, 10000, "viewport.width"),
      height: integer(input.viewport?.height, 100, 10000, "viewport.height"),
    },
    sourceSha: field(input.sourceSha, /^[a-f0-9]{40}$/, "sourceSha"),
    trackedPatchSha256: field(
      input.trackedPatchSha256,
      /^[a-f0-9]{64}$/,
      "trackedPatchSha256",
    ),
    build: {
      files: integer(input.build?.files, 1, 100000, "build.files"),
      sha256: field(input.build?.sha256, /^[a-f0-9]{64}$/, "build.sha256"),
    },
  };
}

/** Allowlist only; never accept participant identifiers, typed values or URLs. */
export function anonymousAttempt(input, metadata) {
  if (input?.consent !== true || input?.completed !== true)
    throw new Error("Explicit consent and a finished attempt are required");
  const pick = (value, allowed) => {
    if (!allowed.includes(value)) throw new Error("Invalid notebook enum");
    return value;
  };
  const count = (value) => {
    if (!Number.isSafeInteger(value) || value < 0 || value > 100000)
      throw new Error("Invalid notebook count");
    return value;
  };
  return {
    schema: 1,
    kind: "anonymous-operational-attempt",
    syntheticData: true,
    consent: true,
    recordedAt: new Date().toISOString(),
    scenario: pick(metadata.scenario, Object.keys(LAB_SCENARIOS)),
    phase: pick(metadata.phase, ["baseline", "change"]),
    seed: labSeed(metadata.seed),
    environment: notebookEnvironment(metadata.environment),
    outcome: pick(input.outcome, ["completed", "incomplete", "abandoned"]),
    help: pick(input.help, ["none", "facilitator", "instructions"]),
    assistiveTechnology: pick(input.assistiveTechnology, [
      "none",
      "screen-reader",
      "other",
      "not-reported",
    ]),
    durationMs: count(input.durationMs),
    clicks: count(input.clicks),
    keys: count(input.keys),
    wrongActivations: count(input.wrongActivations),
    recovery: pick(input.recovery, [
      "completed",
      "incomplete",
      "not-attempted",
    ]),
    limits: [
      "Anonymous self/facilitator report; completion must be reconciled with the synthetic ledger",
      "No participant identity, typed input, screen/audio recording or request payload is included",
      "Synthetic data and local runtime; not production efficacy or real payment evidence",
    ],
  };
}

/** Pair selected explicitly by the facilitator; there is no participant ID. */
export function compareAttempts(baseline, change) {
  const normalized = [];
  for (const attempt of [baseline, change]) {
    if (
      attempt?.kind !== "anonymous-operational-attempt" ||
      attempt.schema !== 1 ||
      attempt.syntheticData !== true ||
      attempt.consent !== true
    )
      throw new Error(
        "Only consented synthetic notebook attempts can be compared",
      );
    // Revalidate measurements/enums without copying arbitrary notebook properties.
    normalized.push(anonymousAttempt({ ...attempt, completed: true }, attempt));
  }
  [baseline, change] = normalized;
  if (baseline.phase !== "baseline" || change.phase !== "change")
    throw new Error("Pair must contain baseline then change");
  if (baseline.scenario !== change.scenario || baseline.seed !== change.seed)
    throw new Error("Pair requires the same task and seed");
  const comparable =
    baseline.environment.browser === change.environment.browser &&
    baseline.environment.platform === change.environment.platform &&
    JSON.stringify(baseline.environment.viewport) ===
      JSON.stringify(change.environment.viewport) &&
    baseline.assistiveTechnology === change.assistiveTechnology;
  return {
    schema: 1,
    kind: "explicit-anonymous-pair",
    scenario: baseline.scenario,
    seed: baseline.seed,
    comparableEnvironment: comparable,
    sameBuild:
      baseline.environment.build?.sha256 === change.environment.build?.sha256,
    baseline: {
      sourceSha: baseline.environment.sourceSha,
      build: baseline.environment.build,
      outcome: baseline.outcome,
      help: baseline.help,
      recovery: baseline.recovery,
    },
    change: {
      sourceSha: change.environment.sourceSha,
      build: change.environment.build,
      outcome: change.outcome,
      help: change.help,
      recovery: change.recovery,
    },
    deltaChangeMinusBaseline: {
      durationMs: change.durationMs - baseline.durationMs,
      wrongActivations: change.wrongActivations - baseline.wrongActivations,
      clicks: change.clicks - baseline.clicks,
      keys: change.keys - baseline.keys,
    },
    limits: [
      "One explicitly selected pair; no statistical significance or population efficacy claim",
      "Facilitator must confirm the same task, assistance policy and participant pairing outside this anonymous notebook",
      ...(comparable
        ? []
        : [
            "Environment differs; do not attribute differences to the product change",
          ]),
    ],
  };
}
