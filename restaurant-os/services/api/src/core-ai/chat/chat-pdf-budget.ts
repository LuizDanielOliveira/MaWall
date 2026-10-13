import { BadRequestException, HttpException, Logger } from '@nestjs/common';
import { Worker } from 'node:worker_threads';

// Process-wide bound, also across tenants. Do not queue uploaded bytes here.
export const PDF_PARSE_CONCURRENCY = 2;
export const PDF_PARSE_DEADLINE_MS = 5_000;
const logger = new Logger('ChatPdfBudget');
let active = 0;

// Only this trusted program is evaluated; document bytes remain workerData.
const program = `
const { parentPort, workerData } = require('node:worker_threads');
const { PDFDocument } = require(workerData.library);
(async () => {
  const document = await PDFDocument.load(workerData.bytes, {
    ignoreEncryption: false, updateMetadata: false, throwOnInvalidObject: true,
  });
  parentPort.postMessage({ pages: document.getPageCount() });
})().catch(() => parentPort.postMessage({ invalid: true }));
`;

/** Wall time/heap bounded, off the API event loop; no provider or file access. */
export async function parseChatPdfPages(
  bytes: Buffer,
  signal?: AbortSignal,
): Promise<number> {
  signal?.throwIfAborted();
  if (active >= PDF_PARSE_CONCURRENCY) {
    throw new HttpException(
      {
        code: 'AI_CHAT_PDF_BUSY',
        message: 'Há PDFs sendo validados. Aguarde e tente novamente.',
      },
      429,
    );
  }
  active += 1;
  const startedAt = Date.now();
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  let outcome = 'failed';
  try {
    const copy = Uint8Array.from(bytes);
    worker = new Worker(program, {
      eval: true,
      execArgv: [],
      workerData: { bytes: copy, library: require.resolve('pdf-lib') },
      transferList: [copy.buffer],
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
        stackSizeMb: 4,
      },
      stdout: true,
      stderr: true,
    });
    // Discard parser diagnostics: they can contain snippets of the document.
    worker.stdout?.resume();
    worker.stderr?.resume();
    const pages = await new Promise<number>((resolve, reject) => {
      timer = setTimeout(() => reject(budgetError()), PDF_PARSE_DEADLINE_MS);
      onAbort = () =>
        reject(
          signal?.reason instanceof Error
            ? signal.reason
            : new Error('AI_CHAT_CANCELLED'),
        );
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) return onAbort();
      worker!.once(
        'message',
        (result: { pages?: number; invalid?: boolean }) => {
          if (result.invalid || !Number.isSafeInteger(result.pages)) {
            reject(
              new BadRequestException(
                'Não foi possível abrir o PDF. Use um arquivo válido e sem senha.',
              ),
            );
          } else resolve(result.pages!);
        },
      );
      worker!.once('error', () => reject(budgetError()));
      worker!.once('exit', () => reject(budgetError()));
    });
    outcome = 'parsed';
    return pages;
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    // Occupy capacity until termination really settles, including timeout/abort.
    try {
      await worker?.terminate();
    } finally {
      active -= 1;
    }
    logger.debug(
      JSON.stringify({
        event: 'ai_chat_pdf_validation',
        outcome,
        durationMs: Date.now() - startedAt,
        inputBytes: bytes.length,
      }),
    );
  }
}

function budgetError() {
  return new HttpException(
    {
      code: 'AI_CHAT_PDF_PARSE_BUDGET',
      message:
        'Este PDF excedeu o orçamento de validação. Simplifique ou divida o documento.',
    },
    422,
  );
}
