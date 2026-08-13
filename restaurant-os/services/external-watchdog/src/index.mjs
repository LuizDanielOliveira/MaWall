import { readWatchdogConfig } from "./config.mjs";
import { runDeadmen } from "./deadman.mjs";
import { handleAlertmanager, handleHeartbeat } from "./ingest.mjs";
import { handleMetrics } from "./metrics.mjs";
import { runDueProbes } from "./probes.mjs";

export async function runScheduled(
  environment,
  { now = new Date(), fetcher = fetch, force = false } = {},
) {
  const config = readWatchdogConfig(environment);
  if (!config.enabled) return { status: "disabled", checks: [] };
  await runDeadmen(config, { now, fetcher });
  const checks = await runDueProbes(config, { now, fetcher, force });
  return { status: "completed", checks };
}

export async function routeRequest(
  request,
  environment,
  { now = new Date(), fetcher = fetch } = {},
) {
  let config;
  try {
    config = readWatchdogConfig(environment);
  } catch {
    return json(503, "WATCHDOG_MISCONFIGURED");
  }
  if (!config.enabled) return json(503, "WATCHDOG_DISABLED");
  const { pathname } = new URL(request.url);
  if (request.method === "POST" && pathname === "/heartbeat") {
    return handleHeartbeat(request, config, { now, fetcher });
  }
  if (request.method === "POST" && pathname === "/alerts") {
    return handleAlertmanager(request, config, { now, fetcher });
  }
  if (request.method === "GET" && pathname === "/metrics") {
    return handleMetrics(request, config, { now });
  }
  return json(404, "NOT_FOUND");
}

const worker = {
  scheduled(_event, environment, context) {
    context.waitUntil(runScheduled(environment));
  },
  fetch(request, environment, _context) {
    return routeRequest(request, environment);
  },
};

export default worker;

function json(status, code) {
  return Response.json(
    { code },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
