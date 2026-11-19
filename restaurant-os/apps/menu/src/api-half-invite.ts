import { PUBLIC_READ, publicRequest } from './api.ts';

/**
 * O CONVITE DO "MEIO A MEIO A DOIS" (prototipo v7, 19/11/2026).
 *
 * Quem esta pedindo cria o convite com a pizza e a 1a metade; a outra pessoa
 * abre o link e responde com a 2a; quem pediu le o convite de tempos em tempos
 * ate a resposta chegar. O servidor so guarda ids, por 30 minutos — nada de
 * nome, telefone ou sacola. Os ids so viram pizza depois de conferidos contra
 * o cardapio carregado (`state/half-invite.ts`).
 */
export type HalfInvite = {
  code: string;
  productId: string;
  firstOptionId: string;
  secondOptionId: string | null;
  expiresAt: string;
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O codigo curto do convite: letras e digitos sem ambiguidade (sem 0/O, 1/I). */
export const HALF_INVITE_CODE = /^[2-9A-HJ-NP-Z]{8}$/;

export function parseHalfInvite(value: unknown): HalfInvite {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('halfInvite:object');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(',') !== 'code,expiresAt,firstOptionId,productId,secondOptionId') throw new Error('halfInvite:keys');
  if (typeof row.code !== 'string' || !HALF_INVITE_CODE.test(row.code)) throw new Error('halfInvite:code');
  if (typeof row.productId !== 'string' || !ID.test(row.productId)) throw new Error('halfInvite:productId');
  if (typeof row.firstOptionId !== 'string' || !ID.test(row.firstOptionId)) throw new Error('halfInvite:firstOptionId');
  if (row.secondOptionId !== null && (typeof row.secondOptionId !== 'string' || !ID.test(row.secondOptionId))) throw new Error('halfInvite:secondOptionId');
  if (typeof row.expiresAt !== 'string' || !Number.isFinite(Date.parse(row.expiresAt))) throw new Error('halfInvite:expiresAt');
  return row as HalfInvite;
}

const schema = { id: 'public.halfInvite.response.v1', parse: parseHalfInvite };

/*
 * SEM Idempotency-Key: o servidor declara as duas escritas sem recibo. O POST devolve
 * um codigo novo (um duplicado e so um segundo convite, com teto e 30 min de vida) e
 * o PUT grava estado absoluto: repetir da o mesmo resultado.
 */
export const halfInviteApi = {
  create(slug: string, productId: string, firstOptionId: string, signal?: AbortSignal): Promise<HalfInvite> {
    return publicRequest(`/s/${encodeURIComponent(slug)}/half-invites`, {
      method: 'POST', body: JSON.stringify({ productId, firstOptionId }),
    }, { retry: false, signal, schema });
  },
  read(slug: string, code: string, signal?: AbortSignal): Promise<HalfInvite> {
    return publicRequest(`/s/${encodeURIComponent(slug)}/half-invites/${encodeURIComponent(code)}`, undefined, { ...PUBLIC_READ, signal, schema });
  },
  answer(slug: string, code: string, secondOptionId: string, signal?: AbortSignal): Promise<HalfInvite> {
    return publicRequest(`/s/${encodeURIComponent(slug)}/half-invites/${encodeURIComponent(code)}`, {
      method: 'PUT', body: JSON.stringify({ secondOptionId }),
    }, { retry: false, signal, schema });
  },
};
