import assert from "node:assert/strict";
import test from "node:test";

import { executeBackup, executeWatchdog } from "../src/core.mjs";
import { backupConfig, FakeAdapter } from "./fake-adapter.mjs";

const ID = "11111111-2222-4333-8444-555555555555";
const BACKUP_AT = new Date("2026-08-12T06:15:00.000Z");
const WATCHDOG_AT = new Date("2026-08-12T07:15:00.000Z");

const GIGABYTE = 1_000_000_000;
const MEGABYTE = 1_000_000;

/**
 * BKP-01 — orcamento de storage do watchdog (BACKUP_STORAGE_BUDGET).
 *
 * O plano gratuito do R2 tem 10 GB; o watchdog alerta ANTES da parede, ao
 * atingir 8 GB somados de ciphertext ou um dump medio de 550 MB (que projeta
 * estourar o teto com a retencao cheia de 14 copias). Estes casos exercitam o
 * caminho que nenhum teste cobria: abaixo do orcamento nada alerta; qualquer
 * um dos dois gatilhos vira BACKUP_STORAGE_BUDGET com alerta emitido.
 *
 * O FakeAdapter guarda bytes reais; alocar 8 GB num teste seria absurdo,
 * entao o adapter abaixo reporta tamanhos de listagem sob medida — que e
 * exatamente o dado (object.size do R2) que o watchdog soma.
 */
class ReportedSizeAdapter extends FakeAdapter {
  constructor(options = {}) {
    super(options);
    this.reportedSizes = new Map();
  }

  async listObjects(call) {
    const objects = await super.listObjects(call);
    return objects.map((object) =>
      this.reportedSizes.has(object.key)
        ? { ...object, size: this.reportedSizes.get(object.key) }
        : object,
    );
  }
}

async function committedBackup(adapter) {
  return executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(BACKUP_AT),
    createId: () => ID,
  });
}

test("below the storage budget the watchdog stays healthy and emits no alert", async () => {
  const adapter = new ReportedSizeAdapter();
  await committedBackup(adapter);

  const status = await executeWatchdog({
    config: backupConfig(),
    adapter,
    clock: () => new Date(WATCHDOG_AT),
  });

  assert.equal(status.status, "HEALTHY");
  assert.ok(status.totalBytes > 0);
  assert.ok(status.totalBytes < 8 * GIGABYTE);
  assert.ok(status.averageBytes < 550 * MEGABYTE);
  assert.equal(adapter.alerts.length, 0);
});

test("reaching 8GB of total ciphertext trips BACKUP_STORAGE_BUDGET even with a healthy average", async () => {
  const adapter = new ReportedSizeAdapter();
  await committedBackup(adapter);

  // 20 dumps antigos de 400 MB: total = exatamente 8 GB (o alerta e >=, o
  // orcamento dispara AO ATINGIR), media ~381 MB — abaixo do gatilho de
  // media, para provar que o total sozinho ja derruba.
  for (let index = 0; index < 20; index += 1) {
    const key = `mawall-production/daily/2026-07-${String(index + 1).padStart(2, "0")}/old-${index}.dump.age`;
    adapter.objects.set(key, {
      body: Buffer.from("ciphertext-antigo"),
      metadata: {},
      contentType: "application/octet-stream",
    });
    adapter.reportedSizes.set(key, 400 * MEGABYTE);
  }

  await assert.rejects(
    executeWatchdog({
      config: backupConfig(),
      adapter,
      clock: () => new Date(WATCHDOG_AT),
    }),
    { code: "BACKUP_STORAGE_BUDGET" },
  );
  assert.equal(adapter.alerts.at(-1).operation, "watchdog");
  assert.equal(adapter.alerts.at(-1).code, "BACKUP_STORAGE_BUDGET");
});

test("an average dump above 550MB trips BACKUP_STORAGE_BUDGET before the total ceiling", async () => {
  const adapter = new ReportedSizeAdapter();
  const backup = await committedBackup(adapter);

  // Um unico dump de 600 MB: total (0,6 GB) longe dos 8 GB, mas a media ja
  // projeta 14 copias x 600 MB = 8,4 GB — o alerta precisa soar agora.
  adapter.reportedSizes.set(backup.objectKey, 600 * MEGABYTE);

  await assert.rejects(
    executeWatchdog({
      config: backupConfig(),
      adapter,
      clock: () => new Date(WATCHDOG_AT),
    }),
    { code: "BACKUP_STORAGE_BUDGET" },
  );
  assert.equal(adapter.alerts.at(-1).operation, "watchdog");
  assert.equal(adapter.alerts.at(-1).code, "BACKUP_STORAGE_BUDGET");
});
