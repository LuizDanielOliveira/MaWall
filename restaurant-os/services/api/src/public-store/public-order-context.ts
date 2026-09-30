import {
  BadRequestException,
  ServiceUnavailableException,
  SetMetadata,
} from '@nestjs/common';

/** Identidade de transporte, nao credencial. Permanece no corpo canonico. */
export const PUBLIC_ORDER_PROTOCOL = 'v5' as const;
export const PUBLIC_ORDER_PROTOCOL_HEADER = 'x-public-order-protocol';
export const PUBLIC_ORDER_PROTOCOL_BOUNDARY = 'public-order:protocol-boundary';
export const PublicOrderProtocolBoundary = () =>
  SetMetadata(PUBLIC_ORDER_PROTOCOL_BOUNDARY, true);
const UUID =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export const CUSTOMER_CONTEXT_SHAPE = new RegExp(`^account:v1:(${UUID})$`, 'i');
export const TABLE_CONTEXT_SHAPE = new RegExp(
  `^table:v1:(${UUID}):(${UUID})$`,
  'i',
);

export type PublicOrderContextInput = {
  orderProtocol?: typeof PUBLIC_ORDER_PROTOCOL;
  customerContextRef?: string;
  tableContextRef?: string;
};

export function customerContextRefOf(accountId: string): string {
  return `account:v1:${accountId}`;
}

export function tableContextRefOf(tableId: string, sessionId: string): string {
  return `table:v1:${tableId}:${sessionId}`;
}

export function tableBindingOf(ref: unknown) {
  if (typeof ref !== 'string') return null;
  const match = TABLE_CONTEXT_SHAPE.exec(ref);
  return match
    ? { tableId: match[1].toLowerCase(), sessionId: match[2].toLowerCase() }
    : null;
}

/**
 * Guard antes dos pipes. O bundle legado pode ler active v5, mas nao pode
 * executa-lo anonimamente nem apagar seu snapshot por um 400 de whitelist.
 * Incompatibilidade operacional tem HTTP503 SEM codigo de veredito.
 */
export function assertPublicOrderCaller(body: unknown, header: unknown): void {
  const value =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  // O ValidationPipe instancia DTOs com campos opcionais proprios undefined.
  // Isso continua sendo AUSENCIA no JSON, nao um protocolo informado pelo caller.
  // null ou qualquer outro valor explicito continua sendo marcador incompatível.
  const marked =
    value !== null &&
    Object.hasOwn(value, 'orderProtocol') &&
    value.orderProtocol !== undefined;
  if (
    (marked && value.orderProtocol !== PUBLIC_ORDER_PROTOCOL) ||
    (marked && header !== PUBLIC_ORDER_PROTOCOL) ||
    (header !== undefined && header !== PUBLIC_ORDER_PROTOCOL)
  ) {
    throw new ServiceUnavailableException({
      message:
        'A loja foi atualizada. Abra novamente seu pedido para continuar com seguranca.',
    });
  }
  if (
    value &&
    !marked &&
    (header === PUBLIC_ORDER_PROTOCOL ||
      value.customerContextRef !== undefined ||
      value.tableContextRef !== undefined)
  ) {
    throw new BadRequestException({
      code: 'PUBLIC_ORDER_CONTEXT_REQUIRED',
      message: 'O contexto deste pedido exige o protocolo explicito da loja.',
    });
  }
}
