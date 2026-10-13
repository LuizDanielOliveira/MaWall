import Anthropic from '@anthropic-ai/sdk';
import type { MessageCountTokensParams } from '@anthropic-ai/sdk/resources/messages';
import { deflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  AI_IMAGE_MAX_INPUT_TOKENS,
  AI_PDF_TEXT_INPUT_TOKENS_PER_PAGE,
  maximumProviderInputTokens,
} from '../common/ai-cost';
import type { AiMediaItem } from '../providers/ai-provider.port';
import {
  CLAUDE_IMAGE_TRANSFORMATIONS,
  CLAUDE_MODELS,
} from '../providers/anthropic/anthropic-messages.adapter';

const WIDTH = 2048;
// Largest integer height under the browser's 3.75 MP cap at 2048 px wide.
const HEIGHT = 1831;
const PROMPT = 'Leia este documento sintetico de teste.';
const TIMEOUT_MS = 10_000;

export interface MediaCalibrationFixture {
  name: 'synthetic-image-2048' | 'synthetic-pdf-one-page';
  dimensions: string;
  media: AiMediaItem;
  mediaAllowance: number;
}

export interface MediaCalibrationResult {
  name: MediaCalibrationFixture['name'];
  model: string;
  dimensions: string;
  reservedTokens: number;
  countedTokens: number | null;
  marginTokens: number | null;
  ok: boolean;
}

type CountTokens = (
  request: MessageCountTokensParams,
  options: { signal: AbortSignal },
) => PromiseLike<{ input_tokens: number }>;

/** Deterministic synthetic receipt texture; no external file, EXIF, PII or URL. */
function imageFixture(): Buffer {
  function chunk(name: string, data: Buffer): Buffer {
    const content = Buffer.concat([Buffer.from(name), data]);
    let crc = 0xffffffff;
    for (const byte of content) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, content, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2; // RGB, opaque
  const rows = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const index = y * (WIDTH * 3 + 1) + 1 + x * 3;
      const ink = y > 180 && y % 70 < 12 && x > 160 && x < 1880;
      const tone = ink ? 38 + ((x + y) % 11) : 224 + ((x * 7 + y) % 24);
      rows.fill(tone, index, index + 3);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** At most two fixed-size files, also reused by --dry-run and offline tests. */
export async function mediaCalibrationFixtures(): Promise<
  MediaCalibrationFixture[]
> {
  const png = imageFixture();
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));
  pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));
  pdf.setCreator('Sinapse synthetic calibration');
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const image = await pdf.embedPng(png);
  page.drawImage(image, { x: 24, y: 24, width: 564, height: 744 });
  page.drawText('DOCUMENTO SINTETICO - SEM VALOR FISCAL', {
    x: 35,
    y: 752,
    size: 14,
    font,
  });
  for (let line = 0; line < 64; line++) {
    page.drawText(
      `Item teste ${line + 1}: quantidade 2 kg; preco 10,00; total 20,00.`,
      {
        x: 35,
        y: 730 - line * 10,
        size: 9,
        font,
      },
    );
  }
  return [
    {
      name: 'synthetic-image-2048',
      dimensions: `${WIDTH}x${HEIGHT}`,
      media: {
        type: 'media',
        kind: 'image',
        mediaType: 'image/png',
        data: png.toString('base64'),
      },
      mediaAllowance: AI_IMAGE_MAX_INPUT_TOKENS,
    },
    {
      name: 'synthetic-pdf-one-page',
      dimensions: '1 pagina, texto + imagem',
      media: {
        type: 'media',
        kind: 'pdf',
        mediaType: 'application/pdf',
        pageCount: 1,
        data: Buffer.from(await pdf.save()).toString('base64'),
      },
      mediaAllowance:
        AI_IMAGE_MAX_INPUT_TOKENS + AI_PDF_TEXT_INPUT_TOKENS_PER_PAGE,
    },
  ];
}

export function calibrationRequest(
  fixture: MediaCalibrationFixture,
  model: string,
): MessageCountTokensParams {
  const { media } = fixture;
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: PROMPT },
          media.kind === 'pdf'
            ? {
                type: 'document',
                source: {
                  type: 'base64',
                  media_type: 'application/pdf',
                  data: media.data,
                },
              }
            : {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: 'image/png',
                  data: media.data,
                },
                transformations: CLAUDE_IMAGE_TRANSFORMATIONS,
              },
        ],
      },
    ],
  };
}

/** count_tokens only: no messages.create, retries, generation or restaurant data. */
export async function calibrateMedia(
  options: {
    dryRun?: boolean;
    env?: Readonly<Record<string, string | undefined>>;
    countTokens?: CountTokens;
  } = {},
): Promise<MediaCalibrationResult[]> {
  const env = options.env ?? process.env;
  const model = env.ANTHROPIC_DEFAULT_MODEL || 'claude-opus-5-5';
  if (!(CLAUDE_MODELS as readonly string[]).includes(model))
    throw new Error('Modelo de calibracao fora da lista permitida.');
  if (!options.dryRun && !env.ANTHROPIC_API_KEY)
    throw new Error(
      'Defina ANTHROPIC_API_KEY para count_tokens ou use --dry-run.',
    );
  const countTokens = options.dryRun
    ? undefined
    : (options.countTokens ??
      ((request, settings) =>
        new Anthropic({
          apiKey: env.ANTHROPIC_API_KEY,
          baseURL: 'https://api.anthropic.com',
          maxRetries: 0,
          timeout: TIMEOUT_MS,
        }).messages.countTokens(request, settings)));
  const results: MediaCalibrationResult[] = [];
  for (const fixture of await mediaCalibrationFixtures()) {
    const reservedTokens = maximumProviderInputTokens({
      input: [
        { type: 'message', role: 'user', content: PROMPT },
        fixture.media,
      ],
    });
    let countedTokens: number | null = null;
    if (countTokens) {
      try {
        const count = await countTokens(calibrationRequest(fixture, model), {
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (
          !Number.isSafeInteger(count.input_tokens) ||
          count.input_tokens <= 0
        )
          throw new Error('INVALID_COUNT');
        countedTokens = count.input_tokens;
      } catch {
        // Never echo upstream error content, headers, base64 or credentials.
        throw new Error(
          `count_tokens falhou para ${fixture.name}; nenhuma geracao foi solicitada.`,
        );
      }
    }
    results.push({
      name: fixture.name,
      model,
      dimensions: fixture.dimensions,
      reservedTokens,
      countedTokens,
      marginTokens:
        countedTokens === null ? null : reservedTokens - countedTokens,
      ok: countedTokens === null || countedTokens <= reservedTokens,
    });
  }
  return results;
}
