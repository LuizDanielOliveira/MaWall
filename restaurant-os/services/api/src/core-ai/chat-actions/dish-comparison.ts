import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Regionalization } from '@restaurant-os/money-core';
import {
  readCreateDishInput,
  type CreateDishInput,
  type DishDraftSnapshot,
} from './chat-action-drafts';

export const COMPARISON_TTL_MS = 10 * 60 * 1000;
export const COMPARISON_MAX_TOKEN = 32_768;
export const COMPARISON_READ_PERMISSIONS = [
  'report.view',
  'product.view',
  'inventory.view',
] as const;
export const COMPARISON_WRITE_PERMISSIONS = [
  ...COMPARISON_READ_PERMISSIONS,
  'product.manage',
  'inventory.manage',
] as const;
export const CONTRIBUTION_NOTICE =
  'Contribuição parcial: preço menos insumos. Não inclui despesas, taxas de canais ou impostos; não é lucro líquido.';

export type DishComparison = Readonly<{
  snapshotToken: string;
  observedAt: string;
  expiresAt: string;
  currency: string;
  variantes: ReadonlyArray<{
    indice: number;
    nome: string;
    status: 'pronta' | 'faltam_dados';
    precoCents: number | null;
    custoInsumosCents: number | null;
    contribuicaoParcialCents: number | null;
    cmvPercent: number | null;
    porcoes: number | null;
    dadosFaltantes: readonly string[];
    avisos: readonly string[];
    fontes: readonly string[];
  }>;
}>;

export type ComparisonSource = Readonly<{
  snapshotHash: string;
  permissionsHash: string;
  regionalization: Regionalization;
  ingredientIds: readonly string[];
}>;
export type ComparisonToken = ComparisonSource &
  Readonly<{
    version: 1;
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
    expiresAt: number;
    variantes: readonly CreateDishInput[];
  }>;

export function comparisonHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function comparisonPermissions(permissions: readonly string[]): string {
  return comparisonHash([...new Set(permissions)].sort());
}
export function dishSnapshotHash(snapshot: DishDraftSnapshot): string {
  return comparisonHash(snapshot);
}
export function readComparisonVariants(
  input: Readonly<Record<string, unknown>>,
): readonly CreateDishInput[] {
  if (
    Buffer.byteLength(JSON.stringify(input), 'utf8') > 20_000 ||
    !Array.isArray(input.variantes) ||
    input.variantes.length < 2 ||
    input.variantes.length > 3
  ) {
    throw new BadRequestException(
      'Compare de 2 a 3 variantes, com até 20 KB de dados.',
    );
  }
  return input.variantes.map((variant: unknown) => {
    if (!variant || typeof variant !== 'object' || Array.isArray(variant))
      throw new BadRequestException('Variante inválida.');
    const raw = variant as Record<string, unknown>;
    if (Array.isArray(raw.ingredients) && raw.ingredients.length > 40)
      throw new BadRequestException('Cada variante aceita até 40 insumos.');
    return readCreateDishInput(raw);
  });
}
function signature(body: string, secret: string): Buffer {
  if (!secret)
    throw new ServiceUnavailableException(
      'Assinatura da comparação indisponível.',
    );
  return createHmac('sha256', secret)
    .update('mawall:dish-comparison:v1\0')
    .update(body)
    .digest();
}
export function signComparison(value: ComparisonToken, secret: string): string {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${body}.${signature(body, secret).toString('base64url')}`;
  if (token.length > COMPARISON_MAX_TOKEN)
    throw new BadRequestException('Comparação excede o tamanho permitido.');
  return token;
}
export function verifyComparison(
  token: string,
  secret: string,
  now = Date.now(),
): ComparisonToken {
  const stale = () =>
    new ConflictException(
      'Comparação inválida ou expirada. Compare novamente com os dados atuais.',
    );
  if (typeof token !== 'string' || token.length > COMPARISON_MAX_TOKEN)
    throw stale();
  const parts = token.split('.');
  if (parts.length !== 2 || !parts.every((part) => /^[\w-]+$/.test(part)))
    throw stale();
  const expected = signature(parts[0], secret);
  const supplied = Buffer.from(parts[1], 'base64url');
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  )
    throw stale();
  let value: ComparisonToken;
  try {
    value = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8'),
    ) as ComparisonToken;
  } catch {
    throw stale();
  }
  if (
    value.version !== 1 ||
    !Number.isFinite(value.expiresAt) ||
    value.expiresAt <= now ||
    value.expiresAt > now + COMPARISON_TTL_MS ||
    !Array.isArray(value.variantes) ||
    value.variantes.length < 2 ||
    value.variantes.length > 3
  )
    throw stale();
  return value;
}
