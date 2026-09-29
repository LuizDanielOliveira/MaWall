import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import readline from 'node:readline';

/**
 * O LADO DO TESTE do cliente real do portal (`courier-portal-client.mjs`):
 * sobe o processo filho com o MESMO Node do Jest, manda um pedido por linha e
 * espera a resposta dele. Ver o cabecalho do `.mjs` para o que o filho faz.
 */

export type PortalStop = {
  deliveryId: string;
  status: string;
  attempt: { runId: string | null; no: number } | null;
  requiresCode: boolean;
  canArrive: boolean;
  canDeliver: boolean;
  arrivedAt: string | null;
};

export type PortalCommand = {
  kind: string;
  phase: string;
  target: {
    deliveryId: string | null;
    runId: string | null;
    attempt: number | null;
    code: string;
  };
  key: string;
  intentId: string;
  error: { kind: string; code: string | null } | null;
};

export type PortalSummary = {
  phase: string;
  failure: string | null;
  sync: { runId: string | null; revision: number | null };
  view: { runId: string | null; stops: PortalStop[] } | null;
  codeDraft: { stopId: string; value: string } | null;
  declarationDraft: unknown;
  codeFields: Array<{ deliveryId: string | null; value: string }>;
  commands: PortalCommand[];
  notice: { tone: string; text: string } | null;
  cardError: unknown;
};

export type PortalRequest = {
  method: string;
  path: string;
  key: string | null;
  body: Record<string, unknown> | null;
  status: number | null;
  dropped: boolean;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
};

export class CourierPortalDriver {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  private constructor() {
    this.child = spawn(
      process.execPath,
      [join(__dirname, 'courier-portal-client.mjs')],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(`[portal] ${chunk.toString()}`);
    });
    const lines = readline.createInterface({ input: this.child.stdout });
    lines.on('line', (line) => {
      const message = JSON.parse(line) as {
        id: number;
        ok: boolean;
        result?: unknown;
        error?: string;
      };
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      if (message.ok) waiting.resolve(message.result);
      else waiting.reject(new Error(`portal: ${message.error}`));
    });
    this.child.on('exit', (code) => {
      for (const waiting of this.pending.values()) {
        waiting.reject(new Error(`portal saiu com codigo ${code}`));
      }
      this.pending.clear();
    });
  }

  /** O portal aberto no link, contra o servidor do teste. */
  static async open(input: {
    serverBase: string;
    runToken: string;
    portalOrigin: string;
  }): Promise<{ driver: CourierPortalDriver; first: PortalSummary }> {
    const driver = new CourierPortalDriver();
    const first = await driver.send<PortalSummary>({ op: 'mount', ...input });
    return { driver, first };
  }

  state() {
    return this.send<PortalSummary>({ op: 'state' });
  }

  refresh() {
    return this.send<PortalSummary>({ op: 'refresh' });
  }

  input(selector: string, value: string) {
    return this.send<PortalSummary>({ op: 'input', selector, value });
  }

  click(selector: string) {
    return this.send<PortalSummary>({ op: 'click', selector });
  }

  /** A tela ganha foco: o portal rele e confere os comandos incertos. */
  focus() {
    return this.send<PortalSummary>({ op: 'focus' });
  }

  /** A proxima resposta de um POST cujo caminho contem `pathIncludes` se perde. */
  drop(pathIncludes: string) {
    return this.send<{ armed: number }>({ op: 'drop', pathIncludes });
  }

  /** O que saiu do aparelho desde a ultima pergunta (e zera o registro). */
  requests() {
    return this.send<PortalRequest[]>({ op: 'requests' });
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null) return;
    await this.send({ op: 'destroy' }).catch(() => undefined);
    this.child.stdin.end();
  }

  private send<T>(message: Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.child.stdin.write(`${JSON.stringify({ id, ...message })}\n`);
    });
  }
}
