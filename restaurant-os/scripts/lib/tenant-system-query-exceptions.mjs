import { createHash } from "node:crypto";

/** Reviewed system-only query. Digest pins the complete call, including the
 * selected fields and bounded range. It cannot approve a second or broader
 * query merely because it is in the same file or system scope. */
const EXCEPTIONS = [
  {
    id: "projection-ledger-backfill",
    file: "services/api/src/projections/projection.runner.ts",
    owner: "backfill",
    model: "EventStoreEntry",
    op: "findMany",
    digest: "79f0c89b9825a81a5f85bf30a69507286847246d5b810333b6f763353c2b7737",
    reason:
      "Bounded cross-tenant projection receipt discovery; selects only event id/sequence under projection-system scope. See docs/runbooks/projection-application-ledger.md.",
  },
];

export function systemQueryException({ file, owner, model, op, call }, used) {
  const digest = createHash("sha256")
    .update(call.replace(/\s+/gu, " "))
    .digest("hex");
  const exception = EXCEPTIONS.find(
    (item) =>
      item.file === file &&
      item.owner === owner &&
      item.model === model &&
      item.op === op &&
      item.digest === digest,
  );
  if (!exception || used.has(exception.id)) return null;
  used.add(exception.id);
  return exception;
}
