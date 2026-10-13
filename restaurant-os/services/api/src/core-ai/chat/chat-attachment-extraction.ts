import { z } from 'zod';
import { sanitizeAiPayload } from '../common/ai-privacy';
import type { AiStructuredOutput } from '../providers/ai-provider.port';

const text = z.string().max(800);
const cents = z.number().int().min(0).max(1_000_000_000_000);
const itemSchema = z
  .object({
    descricao: text,
    quantidade: z.number().min(0).max(1_000_000_000),
    unidade: z.string().max(32),
    precoUnitarioCents: cents,
    totalCents: cents,
    pagina: z.number().int().min(0).max(30),
    trecho: text,
  })
  .strict();
const extractionSchema = z
  .object({
    tipo: z.string().max(80),
    legivel: z.boolean(),
    fornecedor: z.string().max(280),
    data: z.string().max(40),
    itens: z.array(itemSchema).max(150),
    totalCents: cents,
    naoLidos: z.array(z.string().max(200)).max(200),
    observacoes: z.array(text).max(20),
  })
  .strict();
export type ChatAttachmentExtraction = z.infer<typeof extractionSchema>;
export type ChatAttachmentEvidence = ChatAttachmentExtraction & { ref: string };

/** No nullable or union fields anywhere: the strict grammar stays bounded. */
export const CHAT_ATTACHMENT_OUTPUT: AiStructuredOutput = {
  name: 'chat_attachment_extraction',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      tipo: { type: 'string' },
      legivel: { type: 'boolean' },
      fornecedor: { type: 'string' },
      data: { type: 'string' },
      itens: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            descricao: { type: 'string' },
            quantidade: { type: 'number' },
            unidade: { type: 'string' },
            precoUnitarioCents: { type: 'integer' },
            totalCents: { type: 'integer' },
            pagina: { type: 'integer' },
            trecho: { type: 'string' },
          },
          required: [
            'descricao',
            'quantidade',
            'unidade',
            'precoUnitarioCents',
            'totalCents',
            'pagina',
            'trecho',
          ],
        },
      },
      totalCents: { type: 'integer' },
      naoLidos: { type: 'array', items: { type: 'string' } },
      observacoes: { type: 'array', items: { type: 'string' } },
    },
    required: [
      'tipo',
      'legivel',
      'fornecedor',
      'data',
      'itens',
      'totalCents',
      'naoLidos',
      'observacoes',
    ],
  },
};

export function unreadAttachment(): ChatAttachmentExtraction {
  return {
    tipo: 'documento',
    legivel: false,
    fornecedor: '',
    data: '',
    itens: [],
    totalCents: 0,
    naoLidos: ['/'],
    observacoes: [
      'Não foi possível ler este anexo. Nenhum valor foi inferido.',
    ],
  };
}

export function readAttachmentExtraction(
  value: unknown,
): ChatAttachmentExtraction {
  const parsed = extractionSchema.parse(value);
  if (!parsed.legivel) return unreadAttachment();
  for (const path of parsed.naoLidos) {
    if (path === '/') continue;
    if (!path.startsWith('/') || /~(?![01])/u.test(path))
      throw new Error('INVALID_UNREAD_PATH');
    let current: unknown = parsed;
    for (const part of path.slice(1).split('/')) {
      const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
      if (
        !current ||
        typeof current !== 'object' ||
        !Object.hasOwn(current, key)
      )
        throw new Error('INVALID_UNREAD_PATH');
      current = (current as Record<string, unknown>)[key];
    }
  }
  return extractionSchema.parse(sanitizeAiPayload(parsed));
}
