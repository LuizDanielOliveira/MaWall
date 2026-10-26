import { envSchema } from "../services/api/src/config/env.schema";

// Only field names leave the subprocess. Zod issue messages may contain values.
const result = envSchema.safeParse(process.env);
const fields = result.success
  ? []
  : [
      ...new Set(
        result.error.issues.map((issue) =>
          String(issue.path[0] ?? "environment"),
        ),
      ),
    ].sort();
process.stdout.write(`${JSON.stringify({ valid: result.success, fields })}\n`);
process.exitCode = result.success ? 0 : 1;
