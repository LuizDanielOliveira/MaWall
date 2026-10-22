import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";

const ID = Object.freeze({
  tenantId: "drill-tenant",
  branchId: "drill-branch",
  connectionId: "drill-catalog-connection",
  merchantRef: "drill-catalog-merchant",
  parent: "drill-catalog-publication",
  itemChild: "drill-catalog-item-child",
  optionChild: "drill-catalog-option-child",
  itemSuccessor: "drill-catalog-item-successor",
  optionSuccessor: "drill-catalog-option-successor",
  item: "drill-product-1",
  option: "drill-catalog-option",
});
export const CATALOG_RECOVERY_IDS = ID;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}

export function catalogRecoveryFingerprint(snapshot) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(snapshot)))
    .digest("hex");
}

export function assertCatalogRecoverySnapshot(expected, actual) {
  if (
    catalogRecoveryFingerprint(expected) !== catalogRecoveryFingerprint(actual)
  )
    throw new Error("CATALOG_RECOVERY_SNAPSHOT_MISMATCH");
}

export async function catalogPublicationEnumAvailable(query) {
  const rows = await query(`SELECT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
    JOIN pg_namespace n ON n.oid=t.typnamespace
    WHERE n.nspname='public' AND t.typname='ProviderCommandType'
      AND e.enumlabel='PUBLISH_CATALOG_ITEM'
  ) AS supported`);
  return rows[0]?.supported === true;
}

/** Called only AFTER forward migration; the previous backup stays schema-compatible. */
export async function seedCatalogPublicationRecoveryFixture(query) {
  if (!(await catalogPublicationEnumAvailable(query)))
    return { status: "NOT_APPLICABLE", reason: "PUBLICATION_ENUM_ABSENT" };
  await query(
    `INSERT INTO "IntegrationConnection"
    (id,"publicId","tenantId","branchId",provider,"displayName",config,"executionRevision","updatedAt")
    VALUES ($1,$1,$2,$3,'ifood','Synthetic recovery catalog',$4::jsonb,1,now())`,
    [
      ID.connectionId,
      ID.tenantId,
      ID.branchId,
      JSON.stringify({ merchantId: ID.merchantRef }),
    ],
  );
  const parentPayload = {
    resourceKeys: [`ITEM:${ID.item}`, `OPTION:${ID.option}`],
    actorId: "synthetic-recovery",
    reason: "Synthetic publication receipt recovery proof",
    catalogUncertainty: true,
    catalogReceipt: {
      batchId: "drill-accepted-batch",
      resourceId: null,
      wholeBatch: true,
      expectedResourceIds: [ID.item, ID.option],
      expectedPublication: {
        itemId: ID.item,
        productId: ID.item,
        externalCode: ID.item,
        categoryId: "drill-category",
        name: "Synthetic meal",
        description: "Restored publication expectation",
        imagePath: "synthetic/meal.webp",
        priceCents: 2290,
        status: "AVAILABLE",
        groups: [
          {
            id: "drill-catalog-group",
            min: 0,
            max: 1,
            sequence: 0,
            name: "Synthetic extras",
            status: "AVAILABLE",
            options: [
              {
                id: ID.option,
                productId: ID.option,
                name: "Synthetic option",
                imagePath: "synthetic/option.webp",
                priceCents: 100,
                status: "AVAILABLE",
                sequence: 0,
              },
            ],
          },
        ],
      },
    },
    // This fixture is never dispatched: the preserved plan is deliberately identifiable.
    publicationPlan: { recoveryFixture: true, productId: ID.item },
  };
  const rows = [
    [ID.parent, ID.item, "PUBLISH_CATALOG_ITEM", "FAILED", 1, 1, parentPayload],
    [
      ID.itemChild,
      ID.item,
      "UPDATE_CATALOG_ITEM_PRICE",
      "PENDING",
      1,
      0,
      {
        publicationCommandId: ID.parent,
        catalogUncertainty: false,
        priceCents: 2390,
      },
    ],
    [
      ID.optionChild,
      ID.option,
      "PAUSE_CATALOG_OPTION",
      "PENDING",
      1,
      0,
      { publicationCommandId: ID.parent, catalogUncertainty: false },
    ],
    [
      ID.itemSuccessor,
      ID.item,
      "UPDATE_CATALOG_ITEM_PRICE",
      "PENDING",
      2,
      0,
      { catalogUncertainty: false, priceCents: 2490 },
    ],
    [
      ID.optionSuccessor,
      ID.option,
      "RESUME_CATALOG_OPTION",
      "PENDING",
      2,
      0,
      { catalogUncertainty: false },
    ],
  ];
  for (const [index, row] of rows.entries()) {
    // The real INSERT trigger binds commands to the current connection revision.
    // Rotate only after writing the accepted publication and its original children.
    if (index === 3)
      await query(
        `UPDATE "IntegrationConnection" SET "executionRevision"=2,"updatedAt"=now()
        WHERE "tenantId"=$1 AND "branchId"=$2 AND id=$3`,
        [ID.tenantId, ID.branchId, ID.connectionId],
      );
    const [id, externalId, type, status, revision, attempts, payload] = row;
    await query(
      `INSERT INTO "ProviderCommandJournal"
      (id,"tenantId","branchId","connectionId","executionRevision","merchantRef","externalId",
       type,status,"idempotencyKey",attempts,payload,"providerRef","lastError","createdAt","updatedAt")
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::"ProviderCommandType",$9::"ProviderCommandStatus",
        $1,$10,$11::jsonb,$12,$13,$14::timestamptz,$14::timestamptz)`,
      [
        id,
        ID.tenantId,
        ID.branchId,
        ID.connectionId,
        revision,
        ID.merchantRef,
        externalId,
        type,
        status,
        attempts,
        JSON.stringify(payload),
        id === ID.parent ? "drill-accepted-batch" : null,
        id === ID.parent ? "CATALOG_BATCH_PROCESSING" : null,
        new Date(Date.UTC(2026, 9, 22, 0, 0, index)).toISOString(),
      ],
    );
  }
  return {
    status: "SEEDED",
    commands: rows.length,
    revisionRotation: "1 -> 2",
  };
}

/** Capture every journal field, including bigint sequence as text and the full JSON receipt. */
export async function readCatalogPublicationRecoverySnapshot(query) {
  const connection = await query(
    `SELECT to_jsonb(c) AS value FROM "IntegrationConnection" c
    WHERE "tenantId"=$1 AND "branchId"=$2 AND id=$3`,
    [ID.tenantId, ID.branchId, ID.connectionId],
  );
  const commands = await query(
    `SELECT
    (to_jsonb(j) - 'sequence') || jsonb_build_object('sequence',j.sequence::text) AS value
    FROM "ProviderCommandJournal" j WHERE "tenantId"=$1 AND "branchId"=$2 AND "connectionId"=$3
    ORDER BY j.sequence`,
    [ID.tenantId, ID.branchId, ID.connectionId],
  );
  return {
    connection: connection.map((row) => row.value),
    commands: commands.map((row) => row.value),
  };
}

export function assertCatalogPublicationFixtureAbsent(snapshot) {
  if (snapshot.connection.length || snapshot.commands.length)
    throw new Error("CATALOG_RECOVERY_PREVIOUS_BACKUP_CONTAINS_FUTURE_FIXTURE");
}

/** Real product predicates, not a duplicated SQL approximation of their ordering policy. */
export async function verifyCatalogPublicationRecoveryPredicates(tx, helpers) {
  const rows = await tx.providerCommandJournal.findMany({
    where: {
      tenantId: ID.tenantId,
      branchId: ID.branchId,
      connectionId: ID.connectionId,
    },
  });
  if (rows.length !== 5) throw new Error("CATALOG_RECOVERY_ROWS_MISSING");
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of [ID.itemChild, ID.optionChild]) {
    const child = byId.get(id);
    if (!child || (await helpers.publicationDependencySatisfied(tx, child)))
      throw new Error("CATALOG_RECOVERY_CHILD_NOT_BLOCKED");
  }
  const barriers = [];
  for (const id of [ID.itemSuccessor, ID.optionSuccessor]) {
    const command = byId.get(id);
    if (!command) throw new Error("CATALOG_RECOVERY_ROWS_MISSING");
    const blocker = await helpers.findCatalogResourceBlocker(
      tx,
      command,
      helpers.catalogCommandResourceKeys(command),
      { excludeIds: [id], before: command },
    );
    if (blocker?.id !== ID.parent)
      throw new Error("CATALOG_RECOVERY_SUCCESSOR_NOT_BLOCKED_BY_PUBLICATION");
    barriers.push({ commandId: id, blockedBy: blocker.id });
  }
  const unrelated = await helpers.findCatalogResourceBlocker(
    tx,
    byId.get(ID.itemSuccessor),
    ["ITEM:drill-unrelated-product"],
  );
  if (unrelated) throw new Error("CATALOG_RECOVERY_UNRELATED_RESOURCE_BLOCKED");
  return {
    status: "VERIFIED",
    blockedChildren: 2,
    barriers,
    unrelatedResourceBlocked: false,
  };
}

export async function proveCatalogPublicationRecoveryBarriers({
  source,
  databaseUrl,
}) {
  const target = new URL(databaseUrl);
  if (
    target.protocol !== "postgresql:" ||
    target.hostname !== "127.0.0.1" ||
    !target.port ||
    !/^\/[a-z][a-z0-9_]{0,30}_drill_[a-f0-9]{32}$/.test(target.pathname) ||
    target.search ||
    target.hash
  )
    throw new Error("CATALOG_RECOVERY_TARGET_REFUSED");
  const req = createRequire(join(source, "package.json"));
  const { PrismaClient } = req("@prisma/client");
  const { PrismaPg } = req("@prisma/adapter-pg");
  const helpers = req(
    join(source, "dist/integrations/catalog-publication-journal-state.js"),
  );
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const mode = await tx.$queryRawUnsafe("SHOW transaction_read_only");
      if (mode[0]?.transaction_read_only !== "on")
        throw new Error("CATALOG_RECOVERY_READONLY_REQUIRED");
      return {
        ...(await verifyCatalogPublicationRecoveryPredicates(tx, helpers)),
        readOnlyTransaction: true,
        scope: "COMPILED_CURRENT_ARTIFACT_READ_ONLY_BARRIER_PREDICATES",
        notProven: [
          "WORKER_DISPATCH_OR_PROVIDER_REPLAY",
          "OLD_WORKER_NEW_ENUM_COMPATIBILITY",
        ],
      };
    });
  } finally {
    await prisma.$disconnect();
  }
}
