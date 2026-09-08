import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const compose = [
  "compose",
  "--file",
  "docker-compose.yml",
  "--profile",
  "kafka",
];
const broker = "brokers=127.0.0.1:19092";
export const localKafkaTopics = Object.freeze([
  "billing.v1",
  "cash.v1",
  "inventory.v1",
  "orders.v1",
  "platform.v1",
  "production.v1",
  "realtime.v1",
  "restaurant.consumer.dlq.v1",
  "table-sessions.v1",
]);

async function runDocker(args, timeout = 30_000) {
  return execute("docker", args, {
    cwd: projectRoot,
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
}

/** No API environment writes, database operations, or remote broker connections. */
export async function prepareLocalKafka({
  run = runDocker,
  log = console.log,
} = {}) {
  try {
    await run(["info", "--format", "{{.ServerVersion}}"], 15_000);
  } catch {
    throw new Error(
      "Docker indisponivel. Abra o Docker Desktop, aguarde o motor iniciar e execute pnpm infra:kafka novamente.",
    );
  }

  log(
    "[Kafka local] Iniciando o broker e aguardando readiness. O primeiro download pode levar alguns minutos...",
  );
  await run(
    [...compose, "up", "-d", "--wait", "--wait-timeout", "120", "kafka"],
    600_000,
  );
  const rpk = (args) =>
    run([...compose, "exec", "-T", "kafka", "rpk", ...args, "-X", broker]);

  log(
    "[Kafka local] Preparando os 9 topicos do Mawall (preserva topicos e mensagens existentes)...",
  );
  await rpk([
    "topic",
    "create",
    ...localKafkaTopics,
    "--if-not-exists",
    "--partitions",
    "1",
    "--replicas",
    "1",
    "--topic-config",
    "retention.ms=604800000",
    "--topic-config",
    "retention.bytes=67108864",
  ]);
  const listed = await rpk(["topic", "list", "--format", "json"]);
  const topics = JSON.parse(listed.stdout);
  if (!Array.isArray(topics))
    throw new Error("Resposta invalida ao conferir os topicos do Kafka local.");
  const names = new Set(
    topics.map((topic) =>
      typeof topic === "string" ? topic : (topic.name ?? topic.topic),
    ),
  );
  const missing = localKafkaTopics.filter((topic) => !names.has(topic));
  if (missing.length)
    throw new Error(`Kafka local ainda sem os topicos: ${missing.join(", ")}.`);

  log("[Kafka local] Pronto: 127.0.0.1:9092, 9 topicos confirmados.");
  log("Inicie a API: pnpm --filter api start:dev");
  log(
    "Para parar somente o broker, preservando os dados: docker compose --profile kafka stop kafka",
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    console.error(
      "Uso: pnpm infra:kafka (broker local, sem alterar o .env da API).",
    );
    process.exitCode = 1;
  } else {
    try {
      await prepareLocalKafka();
    } catch (error) {
      console.error(
        `[Kafka local] Falha: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (error?.stderr) console.error(error.stderr.trim());
      console.error(
        "Diagnostico: docker compose --profile kafka logs --tail=80 kafka",
      );
      process.exitCode = 1;
    }
  }
}
