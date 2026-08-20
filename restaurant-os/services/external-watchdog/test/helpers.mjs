import {
  decideHeartbeatAcceptance,
  normalizeAuthorityCommand,
} from "../src/heartbeat-authority-contract.mjs";
import { readWatchdogConfig } from "../src/config.mjs";

export const NOW = new Date("2026-08-12T12:00:00.000Z");
export const SHA = "0123456789abcdef0123456789abcdef01234567";
export const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const FINANCIAL_CATALOG = Object.freeze([
  Object.freeze({
    table: "Bill",
    columns: Object.freeze(["id", "totalCents"]),
    identity: Object.freeze(["id"]),
    scope: Object.freeze([]),
    money: Object.freeze(["totalCents"]),
    moneyArrays: Object.freeze([]),
    group: null,
  }),
]);
const FINANCIAL_FINGERPRINT = Object.freeze({
  version: 2,
  tables: Object.freeze({
    Bill: Object.freeze({
      rows: "1",
      sum_totalCents: "100",
      digest: "a".repeat(32),
    }),
  }),
  groups: Object.freeze({}),
});

/**
 * O QUE A API DE PRODUCAO REALMENTE DEVOLVE, copiado do ar em 16/08/2026.
 *
 * O fixture antigo tinha quatro campos e por isso a suite ficou verde enquanto
 * producao disparava um SEV1 falso: `/api/health/version` publica o CATALOGO DE
 * CAPACIDADES do release, e uma delas se chama `PUBLIC_ADDRESS_MAP`. A
 * substring "address" batia no scanner de vazamento e o dono recebeu "URGENTE
 * ... erro=POSSIBLE_DATA_LEAK" para um erro de ler a versao. Um fixture que nao
 * se parece com producao nao prova nada sobre producao — por isso o nome da
 * capacidade fica aqui, literal.
 */
export const API_VERSION_EXTRAS = Object.freeze({
  commitSource: "RAILWAY_GIT_COMMIT_SHA",
  processRole: "api",
  migrationHead: "20260815170000_money01_cash_adjustment_signed_amount",
  schemaFingerprint: "sha256:06a15efa82f12a20",
  configFingerprint: "4b7a39c0d20b8137",
  featureFlags: Object.freeze({
    PUBLIC_STOREFRONT: true,
    PUBLIC_PICKUP: true,
    PUBLIC_DELIVERY: false,
    PUBLIC_PIX_ONLINE: false,
    PUBLIC_CARD_ONLINE: false,
    PUBLIC_VOUCHER_ON_DELIVERY: false,
    AI_MODE: "read-only",
    IFOOD_ENABLED: false,
    INTEGRATION_WRITES_ENABLED: false,
    IMPERSONATION_ENABLED: false,
    SELF_SERVICE_ONBOARDING: false,
    DELIVERY_ENABLED: true,
    PUBLIC_COUPON: false,
    PUBLIC_ADDRESS_MAP: false,
  }),
});

export class MemoryKv {
  values = new Map();

  async get(key, type) {
    const raw = this.values.get(key);
    if (raw === undefined) return null;
    return type === "json" ? JSON.parse(raw) : raw;
  }

  async put(key, value) {
    this.values.set(key, String(value));
  }
}

export class MemoryHeartbeatAuthorityNamespace {
  objects = new Map();

  getByName(name) {
    if (!this.objects.has(name)) {
      this.objects.set(name, new MemoryHeartbeatAuthority(name));
    }
    return this.objects.get(name);
  }
}

class MemoryHeartbeatAuthority {
  current = null;
  tail = Promise.resolve();

  constructor(name) {
    this.name = name;
  }

  acceptHeartbeat(command) {
    const operation = this.tail.then(() => {
      const normalized = normalizeAuthorityCommand(command, this.name);
      const decision = decideHeartbeatAcceptance(normalized, this.current);
      if (decision.disposition === "accepted") {
        this.current = decision.heartbeat;
      }
      return structuredClone(decision);
    });
    this.tail = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  async getCurrent(streamId) {
    await this.tail;
    if (streamId !== this.name) {
      throw new Error("HEARTBEAT_AUTHORITY_STREAM_MISMATCH");
    }
    return this.current === null ? null : structuredClone(this.current);
  }
}

export class MemoryR2 {
  objects = new Map();

  async list({ prefix }) {
    return {
      objects: [...this.objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({
          key,
          size: value.bytes.byteLength,
          uploaded: NOW,
        })),
      truncated: false,
    };
  }

  async get(key) {
    const value = this.objects.get(key);
    if (!value) return null;
    return { arrayBuffer: async () => value.bytes.slice(0) };
  }

  async head(key) {
    const value = this.objects.get(key);
    if (!value) return null;
    return {
      size: value.bytes.byteLength,
      customMetadata: value.customMetadata,
    };
  }

  putJson(key, value, customMetadata = {}) {
    this.objects.set(key, {
      bytes: new TextEncoder().encode(JSON.stringify(value)).buffer,
      customMetadata,
    });
  }

  putBytes(key, size, customMetadata = {}) {
    this.objects.set(key, {
      bytes: new Uint8Array(size).buffer,
      customMetadata,
    });
  }
}

export function enabledEnvironment(overrides = {}) {
  const state = overrides.WATCHDOG_STATE ?? new MemoryKv();
  const backups = overrides.BACKUPS ?? new MemoryR2();
  const heartbeatAuthority =
    overrides.SYNTHETIC_HEARTBEAT_AUTHORITY ??
    new MemoryHeartbeatAuthorityNamespace();
  return {
    WATCHDOG_ACTIVATION: "production:enabled:v1",
    WATCHDOG_ENVIRONMENT: "production",
    CF_VERSION_METADATA: {
      id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      tag: SHA,
      timestamp: "2026-08-12T11:30:00.000Z",
    },
    API_BASE_URL: "https://api.example.invalid",
    ADMIN_BASE_URL: "https://admin.example.invalid",
    MENU_BASE_URL: "https://menu.example.invalid",
    MENU_STATUS_URL: "https://api.example.invalid/public/v1/s/sandbox/status",
    SITE_ORIGIN: "https://site.example.invalid",
    API_OBSERVABILITY_TOKEN: "a".repeat(32),
    WATCHDOG_INGEST_TOKEN: "b".repeat(32),
    DISCORD_WEBHOOK_URL:
      "https://discord.com/api/webhooks/123456789/receiver-token-value",
    BACKUP_PREFIX: "mawall-production/daily/",
    R2_S3_ENDPOINT: `https://${"a".repeat(32)}.r2.cloudflarestorage.com`,
    R2_S3_BUCKET: "mawall-backups",
    R2_S3_ACCESS_KEY_ID: "r".repeat(32),
    R2_S3_SECRET_ACCESS_KEY: "s".repeat(64),
    WATCHDOG_STATE: state,
    BACKUPS: backups,
    SYNTHETIC_HEARTBEAT_AUTHORITY: heartbeatAuthority,
    ...overrides,
  };
}

export function readTestWatchdogConfig(environment) {
  return readWatchdogConfig(environment, {
    createBackups: () => environment.BACKUPS,
  });
}

export function withTestBackups(environment, options = {}) {
  return {
    ...options,
    createBackups: () => environment.BACKUPS,
  };
}

export function seedBackup(backups, overrides = {}) {
  const objectKey = `mawall-production/daily/2026/08/20260812T055500Z_${SHA}_${BACKUP_ID}.dump.age`;
  const manifestKey = objectKey.replace(".dump.age", ".manifest.json");
  const manifest = {
    schemaVersion: 1,
    status: "COMMITTED",
    backupId: BACKUP_ID,
    environment: "production",
    startedAt: "2026-08-12T05:55:00.000Z",
    finishedAt: "2026-08-12T06:00:00.000Z",
    gitSha: SHA,
    deploymentId: "deployment-123",
    migration: "20260812045000_pub01_public_order_idempotency",
    postgresServerVersion: "16.14",
    pgDumpVersion: "16.14",
    dumpFormat: "custom",
    encryption: "age",
    recipientFingerprint: `sha256:${"c".repeat(24)}`,
    retentionClass: "daily",
    objectKey,
    plaintextBytes: 2_048,
    encryptedBytes: 2_100,
    plaintextSha256: "d".repeat(64),
    encryptedSha256: "e".repeat(64),
    restoreListEntries: 100,
    sentinels: {
      migrations: "193",
      tenants: "2",
      users: "10",
      orders: "100",
      bills: "90",
      payments: "80",
      cashRegisters: "5",
      stockMovements: "40",
      outboxEvents: "200",
      auditLogs: "300",
    },
    financialCatalog: FINANCIAL_CATALOG,
    financialCatalogSha256:
      "18685077b275634497705deb877d1ed4b0fcf6372362493ebaa48ae0d361e575",
    financialFingerprint: FINANCIAL_FINGERPRINT,
    financialFingerprintSha256:
      "44ee1032d9fe20cb04ac8b40ac1da18c1d58181c4ddedbc061aa2fb34530a311",
    ...overrides,
  };
  backups.putBytes(objectKey, manifest.encryptedBytes, {
    "backup-id": manifest.backupId,
    "encrypted-sha256": manifest.encryptedSha256,
    environment: manifest.environment,
    "schema-version": "1",
  });
  backups.putJson(manifestKey, manifest, {
    "backup-id": manifest.backupId,
    "schema-version": "1",
  });
  return { objectKey, manifestKey, manifest };
}

export function healthyFetcher({
  calls = [],
  override,
  clock = () => NOW,
} = {}) {
  return async (input, init = {}) => {
    const url = String(input);
    const observedNow = clock();
    calls.push({ url, init });
    if (override) {
      const overridden = await override(url, init);
      if (overridden) return overridden;
    }
    if (url.startsWith("https://discord.com/api/webhooks/")) {
      return new Response(null, { status: 204 });
    }
    if (url === "https://api.example.invalid/health/live") {
      return json({
        status: "ok",
        service: "restaurant-os-api",
        timestamp: observedNow.toISOString(),
      });
    }
    if (url === "https://api.example.invalid/health/ready") {
      return json({
        status: "ok",
        service: "restaurant-os-api",
        database: "connected",
        timestamp: observedNow.toISOString(),
      });
    }
    if (url === "https://api.example.invalid/health/version") {
      return json({
        service: "restaurant-os-api",
        commit: SHA,
        builtAt: "2026-08-12T10:00:00.000Z",
        timestamp: observedNow.toISOString(),
        ...API_VERSION_EXTRAS,
      });
    }
    if (url === "https://api.example.invalid/health/fleet") {
      return json({
        service: "restaurant-os-api",
        ok: true,
        commit: SHA,
        members: [{ component: "api" }],
        problems: [],
        timestamp: observedNow.toISOString(),
        ...API_VERSION_EXTRAS,
      });
    }
    if (url.endsWith("/healthz") || url.endsWith("/version.json")) {
      return json({
        service: url.includes("admin")
          ? "restaurant-os-web"
          : "restaurant-os-menu",
        commit: SHA,
        builtAt: "2026-08-12T10:00:00.000Z",
        configFingerprint: `sha256:${"a".repeat(16)}`,
      });
    }
    if (url === "https://site.example.invalid/") {
      return new Response(
        '<!doctype html><html lang="pt-BR"><head><title>MaWall</title></head><body><main>MaWall</main></body></html>',
        {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        },
      );
    }
    if (url.includes("/public/v1/s/")) {
      return json({
        open: true,
        reason: null,
        nextOpenAt: null,
        serverNow: observedNow.toISOString(),
        staleAfter: new Date(observedNow.getTime() + 25_000).toISOString(),
      });
    }
    throw new Error("unexpected fetch");
  };
}

export function json(value, init = {}) {
  return Response.json(value, init);
}

export function post(path, value, token = "b".repeat(32), headers = {}) {
  return new Request(`https://watchdog.example.invalid${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(value),
  });
}
