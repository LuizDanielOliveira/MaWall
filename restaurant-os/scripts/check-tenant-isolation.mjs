import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hasTenantBranchIndex } from "./lib/tenant-index-contract.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const prismaDir = join(root, "services", "api", "prisma");
const schemaPath = join(prismaDir, "schema.prisma");
const contractPath = join(prismaDir, "tenant-isolation.contract.json");
const migrationsPath = join(prismaDir, "migrations");
const apiSourcePath = join(root, "services", "api", "src");

const [schema, contractText] = await Promise.all([
  readFile(schemaPath, "utf8"),
  readFile(contractPath, "utf8"),
]);
const contract = JSON.parse(contractText);
const models = parseModels(schema);
const failures = [];

checkScopeInventory();
checkScopeShapes();
checkInheritedScopes();
checkCriticalRelations();
await checkRuntimePrismaClientBoundary();
await checkMigrationValidationContract();

if (failures.length > 0) {
  console.error("[tenant-isolation] Contract failed:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exitCode = 1;
} else {
  const classified = Object.values(contract.scopeClasses).flat().length;
  console.log(
    `[tenant-isolation] OK: ${classified} models classified, ` +
      `${contract.criticalRelations.length} critical relations composite, ` +
      `${contract.requiredValidatedConstraints.length} constraints validated by migration.`,
  );
}

function parseModels(source) {
  const result = new Map();
  const matcher = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
  for (const match of source.matchAll(matcher)) {
    const [, name, body] = match;
    result.set(name, { name, body, fields: parseFields(body) });
  }
  return result;
}

function parseFields(body) {
  const fields = new Map();
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\s*(\w+)\s+([^\s]+)(.*)$/);
    if (!match || match[1].startsWith("@@")) continue;
    fields.set(match[1], {
      type: match[2],
      tail: match[3],
      line: line.trim(),
    });
  }
  return fields;
}

function checkScopeInventory() {
  const assigned = new Map();
  for (const [scopeClass, names] of Object.entries(contract.scopeClasses)) {
    for (const name of names) {
      if (assigned.has(name)) {
        fail(
          `${name} is classified as both ${assigned.get(name)} and ${scopeClass}`,
        );
      }
      assigned.set(name, scopeClass);
      if (!models.has(name))
        fail(`${name} is classified but absent from schema.prisma`);
    }
  }
  for (const name of models.keys()) {
    if (!assigned.has(name)) {
      fail(`${name} is not classified in tenant-isolation.contract.json`);
    }
  }
}

function checkScopeShapes() {
  for (const name of contract.scopeClasses.global) {
    forbidScopeFields(name);
  }
  for (const name of contract.scopeClasses.inherited) {
    forbidScopeFields(name);
  }
  for (const name of contract.scopeClasses.tenant) {
    requireField(name, "tenantId", false);
    const model = models.get(name);
    if (model?.fields.has("branchId")) {
      fail(`${name} is tenant-scoped but declares branchId`);
    }
  }
  for (const name of contract.scopeClasses.branchRequired) {
    requireField(name, "tenantId", false);
    requireField(name, "branchId", false);
    requireCompoundScopeIndex(name);
  }
  for (const name of contract.scopeClasses.branchOptional) {
    requireField(name, "tenantId", false);
    requireField(name, "branchId", true);
    requireCompoundScopeIndex(name);
  }
}

function checkInheritedScopes() {
  const expected = new Set(contract.scopeClasses.inherited);
  const configured = contract.inheritedScopes ?? {};
  for (const modelName of expected) {
    const edges = configured[modelName];
    if (!Array.isArray(edges) || edges.length === 0) {
      fail(`${modelName} inherited scope has no ownership edge`);
      continue;
    }
    const model = models.get(modelName);
    for (const edge of edges) {
      const relation = model?.fields.get(edge.relation);
      const foreignKey = model?.fields.get(edge.foreignKey);
      if (!relation || !foreignKey) {
        fail(
          `${modelName} inherited edge ${edge.relation}/${edge.foreignKey} is absent`,
        );
        continue;
      }
      const target = relation.type.replace(/[?\[\]]/g, "");
      if (target !== edge.target) {
        fail(
          `${modelName}.${edge.relation} targets ${target}, expected ${edge.target}`,
        );
      }
      const relationFields = relationArray(relation.tail, "fields");
      if (!relationFields.includes(edge.foreignKey)) {
        fail(
          `${modelName}.${edge.relation} does not inherit through ${edge.foreignKey}`,
        );
      }
      const targetClass = Object.entries(contract.scopeClasses).find(
        ([, names]) => names.includes(edge.target),
      )?.[0];
      if (
        !targetClass ||
        targetClass === "global" ||
        targetClass === "inherited"
      ) {
        fail(
          `${modelName}.${edge.relation} target ${edge.target} is not directly tenant-scoped`,
        );
      }
    }
  }
  for (const modelName of Object.keys(configured)) {
    if (!expected.has(modelName)) {
      fail(`${modelName} has inheritedScopes but is not classified inherited`);
    }
  }
}

function checkCriticalRelations() {
  for (const edge of contract.criticalRelations) {
    const model = models.get(edge.model);
    const relation = model?.fields.get(edge.field);
    if (!relation) {
      fail(`${edge.model}.${edge.field} is missing`);
      continue;
    }
    const actualTarget = relation.type.replace(/[?\[\]]/g, "");
    if (actualTarget !== edge.target) {
      fail(
        `${edge.model}.${edge.field} targets ${actualTarget}, expected ${edge.target}`,
      );
    }
    const relationFields = relationArray(relation.tail, "fields");
    const references = relationArray(relation.tail, "references");
    if (!sameArray(relationFields, edge.fields)) {
      fail(
        `${edge.model}.${edge.field} uses fields [${relationFields.join(", ")}], ` +
          `expected [${edge.fields.join(", ")}]`,
      );
    }
    if (!sameArray(references, edge.references)) {
      fail(
        `${edge.model}.${edge.field} references [${references.join(", ")}], ` +
          `expected [${edge.references.join(", ")}]`,
      );
    }
    const target = models.get(edge.target);
    if (!target || !hasCandidateKey(target.body, edge.references)) {
      fail(
        `${edge.target} lacks candidate key [${edge.references.join(", ")}] ` +
          `required by ${edge.model}.${edge.field}`,
      );
    }
    if (!contract.requiredValidatedConstraints.includes(edge.constraint)) {
      fail(
        `${edge.model}.${edge.field} constraint ${edge.constraint} is not in validation contract`,
      );
    }
  }
}

async function checkRuntimePrismaClientBoundary() {
  const files = await collectTypeScriptFiles(apiSourcePath);
  for (const path of files) {
    const source = await readFile(path, "utf8");
    if (/\bnew\s+PrismaClient\s*\(/.test(source)) {
      fail(
        `${path.slice(root.length + 1)} instancia PrismaClient fora de PrismaService`,
      );
    }
  }
}

async function collectTypeScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectTypeScriptFiles(path)));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(path);
    }
  }
  return files;
}

async function checkMigrationValidationContract() {
  const directories = (await readdir(migrationsPath, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const sql = (
    await Promise.all(
      directories.map((directory) =>
        readFile(join(migrationsPath, directory, "migration.sql"), "utf8"),
      ),
    )
  ).join("\n");

  for (const constraint of contract.requiredValidatedConstraints) {
    const escaped = escapeRegex(constraint);
    const addedAt = lastMatchIndex(
      sql,
      new RegExp(`ADD\\s+CONSTRAINT\\s+"${escaped}"`, "gi"),
    );
    const validatedAt = lastMatchIndex(
      sql,
      new RegExp(`VALIDATE\\s+CONSTRAINT\\s+"${escaped}"`, "gi"),
    );
    const droppedAt = lastMatchIndex(
      sql,
      new RegExp(
        `DROP\\s+CONSTRAINT(?:\\s+IF\\s+EXISTS)?\\s+"${escaped}"`,
        "gi",
      ),
    );
    if (addedAt < 0) {
      fail(`migration history does not add constraint ${constraint}`);
    }
    if (validatedAt < addedAt) {
      fail(`migration history does not validate constraint ${constraint}`);
    }
    if (droppedAt > validatedAt) {
      fail(`migration history drops ${constraint} after its last validation`);
    }
  }
}

function forbidScopeFields(name) {
  const model = models.get(name);
  if (!model) return;
  if (model.fields.has("tenantId") || model.fields.has("branchId")) {
    fail(
      `${name} is classified without direct scope but declares tenantId/branchId`,
    );
  }
}

function requireField(modelName, fieldName, optional) {
  const field = models.get(modelName)?.fields.get(fieldName);
  if (!field) {
    fail(`${modelName} must declare ${fieldName}`);
    return;
  }
  const isOptional = field.type.endsWith("?");
  if (isOptional !== optional) {
    fail(
      `${modelName}.${fieldName} optional=${isOptional}, expected ${optional}`,
    );
  }
}

function requireCompoundScopeIndex(name) {
  const body = models.get(name)?.body ?? "";
  if (!hasTenantBranchIndex(body)) {
    fail(
      `${name} lacks an @@index/@@unique/@@id beginning with [tenantId, branchId]`,
    );
  }
}

function relationArray(tail, key) {
  const match = tail.match(new RegExp(`${key}\\s*:\\s*\\[([^\\]]*)\\]`));
  return match ? match[1].split(",").map((value) => value.trim()) : [];
}

function hasCandidateKey(body, fields) {
  if (
    fields.length === 1 &&
    fields[0] === "id" &&
    /^\s*id\s+\S+\s+@id/m.test(body)
  ) {
    return true;
  }
  const wanted = fields.join(",");
  for (const match of body.matchAll(/@@unique\(\[([^\]]+)\]/g)) {
    const actual = match[1]
      .split(",")
      .map((value) => value.trim())
      .join(",");
    if (actual === wanted) return true;
  }
  return false;
}

function sameArray(left, right) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lastMatchIndex(value, expression) {
  let index = -1;
  for (const match of value.matchAll(expression)) index = match.index;
  return index;
}

function fail(message) {
  failures.push(message);
}
