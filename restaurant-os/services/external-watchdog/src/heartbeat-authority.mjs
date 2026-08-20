import { DurableObject } from "cloudflare:workers";

import {
  HEARTBEAT_AUTHORITY_VERSION,
  HEARTBEAT_ORDERING_STATUS,
  assertAuthoritySnapshot,
  decideHeartbeatAcceptance,
  heartbeatStreamId,
  normalizeAuthorityCommand,
} from "./heartbeat-authority-contract.mjs";

export class SyntheticHeartbeatAuthority extends DurableObject {
  constructor(context, environment) {
    super(context, environment);
    context.blockConcurrencyWhile(async () => {
      context.storage.transactionSync(() => this.#migrate());
    });
  }

  acceptHeartbeat(command) {
    const streamId = this.#streamId();
    const normalized = normalizeAuthorityCommand(command, streamId);
    return this.ctx.storage.transactionSync(() => {
      const previous = this.#readCurrent();
      const decision = decideHeartbeatAcceptance(normalized, previous);
      if (decision.disposition === "accepted") {
        this.#persist(decision.heartbeat);
      }
      return decision;
    });
  }

  getCurrent(streamId) {
    if (streamId !== this.#streamId()) {
      throw new Error("HEARTBEAT_AUTHORITY_STREAM_MISMATCH");
    }
    return this.#readCurrent();
  }

  #streamId() {
    const name = this.ctx.id.name;
    if (
      typeof name !== "string" ||
      name !== heartbeatStreamId(name.split(":")[0])
    ) {
      throw new Error("HEARTBEAT_AUTHORITY_STREAM_INVALID");
    }
    return name;
  }

  #migrate() {
    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS _sql_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `);
    const current = sql
      .exec(
        "SELECT COALESCE(MAX(version), 0) AS version FROM _sql_schema_migrations",
      )
      .one().version;
    if (
      !Number.isSafeInteger(current) ||
      current < 0 ||
      current > HEARTBEAT_AUTHORITY_VERSION
    ) {
      throw new Error("HEARTBEAT_AUTHORITY_SCHEMA_UNSUPPORTED");
    }
    if (current < HEARTBEAT_AUTHORITY_VERSION) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS heartbeat_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          stream_id TEXT NOT NULL,
          sequence INTEGER NOT NULL CHECK (sequence >= 1),
          source TEXT NOT NULL CHECK (source = 'synthetic-monitor'),
          environment TEXT NOT NULL CHECK (environment IN ('production', 'staging')),
          received_at TEXT NOT NULL,
          observed_at TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('healthy', 'failed')),
          release_sha TEXT NOT NULL CHECK (length(release_sha) = 40),
          code TEXT,
          stage TEXT,
          last_success_at TEXT,
          CHECK (
            (status = 'healthy' AND code IS NULL) OR
            (status = 'failed' AND code IS NOT NULL)
          )
        );
        INSERT OR IGNORE INTO _sql_schema_migrations (version, applied_at)
        VALUES (1, datetime('now'));
      `);
    }
  }

  #readCurrent() {
    const rows = this.ctx.storage.sql
      .exec(
        `
        SELECT
          stream_id,
          sequence,
          source,
          environment,
          received_at,
          observed_at,
          status,
          release_sha,
          code,
          stage,
          last_success_at
        FROM heartbeat_state
        WHERE singleton = 1
      `,
      )
      .toArray();
    if (rows.length === 0) return null;
    const row = rows[0];
    return assertAuthoritySnapshot(
      {
        version: HEARTBEAT_AUTHORITY_VERSION,
        orderingStatus: HEARTBEAT_ORDERING_STATUS,
        streamId: row.stream_id,
        sequence: row.sequence,
        source: row.source,
        environment: row.environment,
        receivedAt: row.received_at,
        observedAt: row.observed_at,
        status: row.status,
        releaseSha: row.release_sha,
        code: row.code,
        stage: row.stage,
        lastSuccessAt: row.last_success_at,
      },
      this.#streamId(),
    );
  }

  #persist(snapshot) {
    this.ctx.storage.sql.exec(
      `
        INSERT INTO heartbeat_state (
          singleton,
          stream_id,
          sequence,
          source,
          environment,
          received_at,
          observed_at,
          status,
          release_sha,
          code,
          stage,
          last_success_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(singleton) DO UPDATE SET
          stream_id = excluded.stream_id,
          sequence = excluded.sequence,
          source = excluded.source,
          environment = excluded.environment,
          received_at = excluded.received_at,
          observed_at = excluded.observed_at,
          status = excluded.status,
          release_sha = excluded.release_sha,
          code = excluded.code,
          stage = excluded.stage,
          last_success_at = excluded.last_success_at
      `,
      snapshot.streamId,
      snapshot.sequence,
      snapshot.source,
      snapshot.environment,
      snapshot.receivedAt,
      snapshot.observedAt,
      snapshot.status,
      snapshot.releaseSha,
      snapshot.code,
      snapshot.stage,
      snapshot.lastSuccessAt,
    );
  }
}
