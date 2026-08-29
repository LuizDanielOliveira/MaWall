import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../contracts/integration-adapter';
import { IntegrationAdapterError } from '../contracts/integration-adapter';

const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const ABSOLUTE_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/**
 * Teto de tempo de UMA chamada externa quando o chamador nao pede outro.
 *
 * EXPORTADO em 29/08/2026 porque ele deixou de ser detalhe interno: o
 * criterio de homologacao do iFood (modulo Shipping) pede alerta para
 * "endpoint lento > 30s", e este numero e a razao de esse limiar ser
 * INOBSERVAVEL — a requisicao aborta aos 10 s, muito antes. Quem instrumenta
 * a duracao (`ifood.adapter.ts`) deriva o limiar DAQUI em vez de copiar um
 * literal, para que subir ou baixar este teto mova o limiar junto.
 *
 * NAO SUBIR PARA 30 s so para "atender" o criterio: o polling do iFood roda a
 * cada 30 s e a pagina do sync tem prazo de 5-60 s. Um transporte que pode
 * segurar 30 s empilha execucoes e tira a loja do ar esperando uma resposta
 * que ja nao serve para nada.
 */
export const INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS = 10_000;

export class FetchHttpTransport implements IntegrationHttpTransport {
  async request(request: HttpRequest): Promise<HttpResponse> {
    const controller = new AbortController();
    const relativeDeadline =
      Date.now() + (request.timeoutMs ?? INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS);
    const deadline = Math.min(
      relativeDeadline,
      request.deadlineAt?.getTime() ?? Number.POSITIVE_INFINITY,
    );
    if (!Number.isFinite(deadline) || deadline <= Date.now()) {
      // Prazo ja vencido ANTES do envio: `neverDispatched` marca a unica
      // variante de deadline que garante requisicao nenhuma no fio. O
      // `deadlineExceeded()` usado durante o voo NAO leva a flag — la o
      // efeito do outro lado e desconhecido.
      throw new IntegrationAdapterError(
        'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
        'A requisicao externa excedeu seu prazo absoluto.',
        true,
        true,
      );
    }
    const timeout = setTimeout(() => controller.abort(), deadline - Date.now());
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
        redirect: 'error',
      });
      const contentType = response.headers.get('content-type') ?? '';
      const maxBytes = boundedMaxBytes(request.maxResponseBytes);
      const announcedLength = Number(response.headers.get('content-length'));
      if (
        Number.isFinite(announcedLength) &&
        announcedLength >= 0 &&
        announcedLength > maxBytes
      ) {
        controller.abort();
        throw responseTooLarge();
      }
      const responseText = await readBoundedBody(
        response,
        maxBytes,
        deadline,
        controller,
      );
      let body: unknown = responseText;
      if (contentType.includes('json')) {
        try {
          body = JSON.parse(responseText) as unknown;
        } catch {
          body = null;
        }
      }
      // Cabecalhos em minusculas para o contrato: e o que permite ao rate
      // limiter honrar o Retry-After de um 429 sem conhecer o fetch.
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });
      return { status: response.status, body, headers };
    } catch (error) {
      if (error instanceof IntegrationAdapterError) throw error;
      if (controller.signal.aborted) throw deadlineExceeded();
      throw transportFailed();
    } finally {
      clearTimeout(timeout);
    }
  }
}

async function readBoundedBody(
  response: Response,
  maxBytes: number,
  deadline: number,
  controller: AbortController,
) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw deadlineExceeded();
      const result = await readWithDeadline(reader, remaining, controller);
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        throw responseTooLarge();
      }
      chunks.push(result.value);
    }
    return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString(
      'utf8',
    );
  } finally {
    reader.releaseLock();
  }
}

function readWithDeadline(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  remainingMs: number,
  controller: AbortController,
) {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      void reader.cancel('deadline exceeded').catch(() => undefined);
      reject(deadlineExceeded());
    }, remainingMs);
    timer.unref?.();
  });
  return Promise.race([reader.read(), deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function boundedMaxBytes(value: number | undefined) {
  if (!Number.isSafeInteger(value) || !value || value <= 0) {
    return DEFAULT_MAX_RESPONSE_BYTES;
  }
  return Math.min(value, ABSOLUTE_MAX_RESPONSE_BYTES);
}

function responseTooLarge() {
  return new IntegrationAdapterError(
    'INTEGRATION_HTTP_RESPONSE_TOO_LARGE',
    'A resposta externa excedeu o limite seguro.',
  );
}

function deadlineExceeded() {
  return new IntegrationAdapterError(
    'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
    'A requisicao externa excedeu seu prazo absoluto.',
    true,
  );
}

function transportFailed() {
  return new IntegrationAdapterError(
    'INTEGRATION_HTTP_TRANSPORT_FAILED',
    'A requisicao externa falhou antes de receber uma resposta valida.',
    true,
  );
}
