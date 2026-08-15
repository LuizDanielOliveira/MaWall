import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { isDiscordWebhookUrl, readWatchdogConfig } from "../src/config.mjs";
import { executeBackup } from "../src/core.mjs";
import { createProcessAdapter } from "../src/process-adapter.mjs";
import { backupConfig, FakeAdapter } from "./fake-adapter.mjs";

/**
 * BKP — o alerta precisa CHEGAR, e a recusa precisa APARECER.
 *
 * Ate 15/08/2026 o adapter postava o payload estruturado cru em qualquer
 * endpoint, com um header `Authorization: Bearer`. Contra o Discord isso nunca
 * poderia funcionar: a API dele exige `content` (ou embeds/components/file/
 * poll) e responde 400 `50006 Cannot send an empty message` a um corpo que so
 * tem campos desconhecidos. O backup podia falhar as 3h da manha, o processo
 * "alertava", o Discord recusava, e o dono nao ficava sabendo de nada.
 *
 * A suite antiga nunca pegou isso porque TODA assercao de alerta olhava o
 * objeto entregue ao FakeAdapter — ninguem jamais exercitou a requisicao HTTP
 * de verdade. Por isso estes testes sobem um servidor local que aplica as
 * MESMAS regras da API do Discord e conferem os bytes que saem do processo.
 */

const PAYLOAD = Object.freeze({
  schemaVersion: 1,
  operation: "watchdog",
  code: "STORAGE_LIST_FAILED",
  primaryCode: "STORAGE_LIST_FAILED",
  causes: ["COMMAND_FAILED"],
  backupId: "3aa1ee1e-c1ce-4a27-8e9f-af1d29a3e3ff",
  occurredAt: "2026-08-15T03:15:00.000Z",
  severity: "critical",
  mode: "live",
  drill: false,
  environment: "production",
});

/**
 * Discord de mentira que aplica as regras REAIS da API oficial: sem
 * `content`/`embeds`/`components`/`file`/`poll` a mensagem nao existe e a
 * resposta e 400 com o codigo 50006.
 */
async function startFakeDiscord({ status = null } = {}) {
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      requests.push({ headers: request.headers, raw, body: parsed });

      if (status !== null) {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify({ message: "forcado pelo teste" }));
        return;
      }
      const postavel =
        parsed !== null &&
        [
          parsed.content,
          parsed.embeds,
          parsed.components,
          parsed.file,
          parsed.poll,
        ].some((field) => field !== undefined);
      if (!postavel) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            message: "Cannot send an empty message",
            code: 50006,
          }),
        );
        return;
      }
      response.writeHead(204);
      response.end();
    });
  });
  await new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const { port } = server.address();
  return {
    requests,
    url: `http://127.0.0.1:${port}/api/webhooks/1/token-de-mentira`,
    async close() {
      await new Promise((resolvePromise) => server.close(resolvePromise));
    },
  };
}

test("o alerta chega ao Discord como mensagem postavel", async (t) => {
  const discord = await startFakeDiscord();
  t.after(() => discord.close());

  await createProcessAdapter().sendAlert({
    alert: { url: discord.url, token: "t".repeat(64), kind: "discord" },
    payload: PAYLOAD,
  });

  assert.equal(discord.requests.length, 1);
  const [sent] = discord.requests;
  // O campo que a API exige. Sem ele o Discord responde 50006 e nada aparece.
  assert.equal(typeof sent.body.content, "string");
  assert.ok(sent.body.content.length > 0);
  assert.ok(sent.body.content.length <= 2000);
  // O dono precisa entender a mensagem: o fato antes do codigo.
  assert.ok(sent.body.content.includes("FALHA NO BACKUP DO BANCO"));
  assert.ok(sent.body.content.includes("STORAGE_LIST_FAILED"));
  assert.ok(sent.body.content.includes("backup-r2.md"));
});

test("o token do webhook nao e reenviado num header para terceiro", async (t) => {
  const discord = await startFakeDiscord();
  t.after(() => discord.close());

  await createProcessAdapter().sendAlert({
    alert: { url: discord.url, token: "t".repeat(64), kind: "discord" },
    payload: PAYLOAD,
  });

  const [sent] = discord.requests;
  // A rota de webhook nao pede Authorization: o token ja esta no path. Mandar
  // um Bearer so exportaria um segredo nosso sem nenhum ganho.
  assert.equal(sent.headers.authorization, undefined);
  assert.equal(sent.raw.includes("t".repeat(64)), false);
});

test("um ensaio chega marcado como ensaio, nunca como incidente", async (t) => {
  const discord = await startFakeDiscord();
  t.after(() => discord.close());

  await createProcessAdapter().sendAlert({
    alert: { url: discord.url, token: "t".repeat(64), kind: "discord" },
    payload: {
      ...PAYLOAD,
      operation: "restore",
      severity: "info",
      mode: "drill",
      drill: true,
      environment: "drill",
    },
  });

  const [sent] = discord.requests;
  assert.ok(sent.body.content.startsWith("[ENSAIO]"));
  assert.equal(sent.body.content.includes("[CRITICO]"), false);
});

test("uma cadeia de causas gigante nao estoura o limite de 2000 chars", async (t) => {
  const discord = await startFakeDiscord();
  t.after(() => discord.close());

  await createProcessAdapter().sendAlert({
    alert: { url: discord.url, token: "t".repeat(64), kind: "discord" },
    payload: {
      ...PAYLOAD,
      causes: Array.from(
        { length: 400 },
        (_, index) => `CAUSA_NUMERO_${index}`,
      ),
    },
  });

  const [sent] = discord.requests;
  assert.ok(sent.body.content.length <= 2000);
});

test("um receptor generico continua recebendo o payload estruturado", async (t) => {
  const receptor = await startFakeDiscord({ status: 200 });
  t.after(() => receptor.close());

  await createProcessAdapter().sendAlert({
    alert: { url: receptor.url, token: "token-do-receptor", kind: "generic" },
    payload: PAYLOAD,
  });

  const [sent] = receptor.requests;
  assert.equal(sent.body.code, "STORAGE_LIST_FAILED");
  assert.equal(sent.body.severity, "critical");
  assert.equal(sent.headers.authorization, "Bearer token-do-receptor");
});

test("uma recusa do receptor NAO passa silenciosa: vira erro com o status", async (t) => {
  const discord = await startFakeDiscord({ status: 400 });
  t.after(() => discord.close());

  await assert.rejects(
    createProcessAdapter().sendAlert({
      alert: { url: discord.url, token: "t".repeat(64), kind: "discord" },
      payload: PAYLOAD,
    }),
    (error) => {
      assert.equal(error.code, "ALERT_DELIVERY_FAILED");
      assert.equal(error.alertStatus, 400);
      assert.equal(error.alertFailureCode, "ALERT_RECEIVER_HTTP_ERROR");
      return true;
    },
  );
  // 4xx e recusa definitiva: repetir so atrasaria o log que explica o defeito.
  assert.equal(discord.requests.length, 1);
});

test("uma falha transitoria (5xx) e reenviada antes de desistir", async (t) => {
  const discord = await startFakeDiscord({ status: 503 });
  t.after(() => discord.close());

  await assert.rejects(
    createProcessAdapter().sendAlert({
      alert: { url: discord.url, token: "t".repeat(64), kind: "discord" },
      payload: PAYLOAD,
    }),
    { code: "ALERT_DELIVERY_FAILED" },
  );
  assert.equal(discord.requests.length, 3);
});

test("o corpo antigo (sem content) seria recusado pelo Discord", async (t) => {
  const discord = await startFakeDiscord();
  t.after(() => discord.close());

  // Regressao explicita do defeito de 15/08/2026: este era EXATAMENTE o corpo
  // que o servico enviava. O Discord de mentira aplica a regra real e recusa.
  const response = await fetch(discord.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(PAYLOAD),
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 50006);
});

test("o host tem a ultima palavra sobre o formato do corpo", async (t) => {
  // Rede de seguranca: o adapter consulta o host ANTES de confiar no `kind`,
  // entao um alvo montado a mao sem a declaracao (teste, refactor futuro) nao
  // pode voltar a mandar corpo generico para o Discord — seria o mesmo
  // silencio de 15/08/2026. O host loopback de um servidor local nunca sera
  // `discord.com`, entao a consulta e verificada aqui na funcao que o adapter
  // chama, e o formato generico e verificado na entrega.
  assert.equal(
    isDiscordWebhookUrl("https://discord.com/api/webhooks/1/x"),
    true,
  );
  assert.equal(
    isDiscordWebhookUrl("https://ptb.discord.com/api/webhooks/1/x"),
    true,
  );
  assert.equal(
    isDiscordWebhookUrl("https://alerts.example.invalid/backup"),
    false,
  );
  // Host parecido de terceiro NAO recebe o formato do Discord.
  assert.equal(
    isDiscordWebhookUrl("https://discord.com.evil.example/x"),
    false,
  );
  assert.equal(isDiscordWebhookUrl("nao e uma url"), false);

  const receptor = await startFakeDiscord({ status: 200 });
  t.after(() => receptor.close());
  await createProcessAdapter().sendAlert({
    alert: { url: receptor.url, token: "token-do-receptor" },
    payload: PAYLOAD,
  });
  const [sent] = receptor.requests;
  assert.equal(sent.body.code, "STORAGE_LIST_FAILED");
});

test("a config reconhece o canal do Discord pelo host", () => {
  const environment = {
    BACKUP_ENVIRONMENT: "production",
    R2_ENDPOINT: "https://fake.r2.example.invalid",
    R2_BUCKET: "mawall-backups",
    R2_ACCESS_KEY_ID: "chave",
    R2_SECRET_ACCESS_KEY: "segredo",
    BACKUP_PREFIX: "mawall-production",
    BACKUP_ALERT_WEBHOOK_URL:
      "https://discord.com/api/webhooks/111/token-de-mentira",
    BACKUP_ALERT_WEBHOOK_TOKEN: "t".repeat(64),
  };
  assert.equal(readWatchdogConfig(environment).alert.kind, "discord");
  assert.equal(
    readWatchdogConfig({
      ...environment,
      BACKUP_ALERT_WEBHOOK_URL: "https://alerts.example.invalid/backup",
    }).alert.kind,
    "generic",
  );
  // Host parecido de terceiro NAO fala o protocolo do Discord.
  assert.equal(
    readWatchdogConfig({
      ...environment,
      BACKUP_ALERT_WEBHOOK_URL: "https://discord.com.evil.example/webhooks/1/x",
    }).alert.kind,
    "generic",
  );
});

test("o log de falha de entrega diz o status, nao so que falhou", async () => {
  class AdapterQueRecusaAlerta extends FakeAdapter {
    async sendAlert() {
      const error = Object.assign(new Error("recusado"), {
        code: "ALERT_DELIVERY_FAILED",
        alertStatus: 400,
        alertFailureCode: "ALERT_RECEIVER_HTTP_ERROR",
      });
      throw error;
    }
  }
  const adapter = new AdapterQueRecusaAlerta({ failPutFile: true });

  await assert.rejects(executeBackup({ config: backupConfig(), adapter }), {
    code: "STORAGE_UPLOAD_FAILED",
  });

  const linha = adapter.events.find(
    (entry) => entry.event === "alert_delivery_failed",
  );
  assert.ok(linha, "a falha de entrega precisa virar uma linha de log");
  assert.equal(linha.alertStatus, 400);
  assert.equal(linha.alertFailureCode, "ALERT_RECEIVER_HTTP_ERROR");
});

test("o log nunca aceita um status que nao seja codigo HTTP", async () => {
  class AdapterComLixoNoStatus extends FakeAdapter {
    async sendAlert() {
      // Um adapter que devolvesse texto livre aqui poderia empurrar a URL do
      // webhook (com token no path) para dentro do log.
      const error = Object.assign(new Error("recusado"), {
        code: "ALERT_DELIVERY_FAILED",
        alertStatus: "https://discord.com/api/webhooks/1/segredo",
        alertFailureCode: "nao e um codigo",
      });
      throw error;
    }
  }
  const adapter = new AdapterComLixoNoStatus({ failPutFile: true });

  await assert.rejects(executeBackup({ config: backupConfig(), adapter }), {
    code: "STORAGE_UPLOAD_FAILED",
  });

  const linha = adapter.events.find(
    (entry) => entry.event === "alert_delivery_failed",
  );
  assert.equal(linha.alertStatus, undefined);
  assert.equal(linha.alertFailureCode, "ALERT_DELIVERY_FAILED");
  assert.equal(JSON.stringify(linha).includes("segredo"), false);
});
